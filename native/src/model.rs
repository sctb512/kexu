use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Editor {
    #[serde(default)] pub file_name: String,
    #[serde(default)] pub demo_resources: bool,
    #[serde(default)] pub event_defaults_pending: bool,
    #[serde(default)] pub automatic_events: Vec<Vec<Value>>,
    pub tables: BTreeMap<String, Vec<Vec<Value>>>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Lesson {
    pub id: String,
    pub day: usize,
    pub period: usize,
    pub subject: String,
    pub teacher_id: String,
    pub teacher_name: String,
    pub class_id: String,
    pub class_name: String,
    pub grade: String,
    pub resource_id: Option<String>,
    pub resource_name: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Object {
    pub id: String,
    pub name: String,
    #[serde(default)] pub grade: String,
    #[serde(default, rename="type")] pub kind: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Time {
    pub period: usize,
    pub session_period: usize,
    pub session: String,
    pub start: String,
    pub end: String,
    #[serde(default)] pub before_label: String,
}
pub fn text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(value) => value.clone(),
        _ => value.to_string(),
    }
}
pub fn arr(value: &Value) -> Vec<Value> { value.as_array().cloned().unwrap_or_default() }
pub fn parse<T: serde::de::DeserializeOwned>(value: &Value) -> Vec<T> {
    arr(value).into_iter().filter_map(|item| serde_json::from_value(item).ok()).collect()
}
pub const DAYS: [&str; 5] = ["周一","周二","周三","周四","周五"];
pub fn blank_editor() -> Editor {
    serde_json::from_value(json!({
        "fileName":"手动录入", "eventDefaultsPending":true, "tables":{
        "term":[["学校名称",""],["课表抬头名称","课程表"],["学期",""]],
        "grades":[["",4,3]],
        "daily":[["每节课分钟",40],["上午第一节正式开始","08:10"],["下午第一节正式开始","13:35"]],
        "events":[],
        "courses":[["","","","","","","",""]]}})).unwrap()
}
pub fn headers(table: &str) -> Vec<&'static str> {
    match table {
        "term" | "daily" => vec!["字段", "填写内容"],
        "grades" => vec!["年级","上午节数","下午节数"],
        "events" => vec!["课节（自动）","时长/分钟","名称或备注"],
        "resources" => vec!["名称","类型（教室/场地）","不可用时段"],
        _ => vec!["年级","班级","科目","每周课时","教师姓名","同名标识","不可排时段","教室或场地"],
    }
}
pub fn grade_bounds_ready(editor: &Editor) -> bool {
    let mut names=std::collections::HashSet::new();
    for row in editor.tables.get("grades").into_iter().flatten() {
        if row.iter().all(|value|text(value).trim().is_empty()){continue;}
        let name=row.first().map(text).unwrap_or_default().trim().to_string();
        let am=row.get(1).map(text).unwrap_or_default().trim().parse::<usize>().ok();
        let pm=row.get(2).map(text).unwrap_or_default().trim().parse::<usize>().ok();
        if name.is_empty() || !names.insert(name) {return false;}
        if !matches!((am,pm),(Some(a),Some(b)) if a<=8 && b<=8 && (1..=12).contains(&(a+b))) {return false;}
    }
    !names.is_empty()
}
pub fn event_position(value: &Value)->String {text(value).chars().filter(|ch|!ch.is_whitespace()).collect()}
pub fn slots(editor: &Editor) -> Vec<String> {
    if !grade_bounds_ready(editor){return vec![];}
    let mut am = 0;
    let mut pm = 0;
    for row in editor.tables.get("grades").into_iter().flatten() {
        if text(row.first().unwrap_or(&Value::Null)).trim().is_empty() { continue; }
        let a = row.get(1).map(text).unwrap_or_default().trim().parse::<usize>().ok();
        let b = row.get(2).map(text).unwrap_or_default().trim().parse::<usize>().ok();
        if let (Some(a), Some(b)) = (a,b) {
            if a<=8 && b<=8 && (1..=12).contains(&(a+b)) { am=am.max(a); pm=pm.max(b); }
        }
    }
    (1..=am).map(|i| format!("上午第{i}节前")).chain((1..=pm).map(|i| format!("下午第{i}节前"))).collect()
}
pub fn normalize_events(editor: &mut Editor) {
    if !grade_bounds_ready(editor){return;}
    let generated = slots(editor);
    let events = editor.tables.entry("events".into()).or_default();
    events.retain(|row|generated.contains(&row.first().map(event_position).unwrap_or_default()) ||
        (row.iter().skip(1).any(|v|!text(v).trim().is_empty()) && !editor.automatic_events.contains(row)));
    for slot in &generated {
        if !events.iter().any(|row| row.first().map(event_position).as_ref()==Some(slot)) {
            let row=if editor.event_defaults_pending {
                let (minutes,label)=if slot.ends_with("第1节前"){(10,"预备")}else if slot.ends_with("第2节前"){(15,"眼保健操")}else if slot=="上午第3节前"{(30,"大课间")}else{(15,"课间休息")};
                vec![json!(slot),json!(minutes),json!(label)]
            }else{vec![json!(slot),json!(""),json!("")]};
            if editor.event_defaults_pending {editor.automatic_events.push(row.clone());}
            events.push(row);
        }
    }
    editor.event_defaults_pending=false;
    editor.automatic_events.retain(|row|events.contains(row));
    let positions: HashMap<_, _> = generated.into_iter().enumerate().map(|(i,slot)|(slot,i)).collect();
    events.sort_by_key(|row| positions.get(&row.first().map(event_position).unwrap_or_default()).copied().unwrap_or(100));
}
pub fn tsv(text: &str) -> Vec<Vec<Value>> {
    let mut result = vec![];
    let mut row = vec![];
    let mut cell = String::new();
    let mut quote = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c=='"' && (quote || cell.is_empty()) {
            if quote && chars.peek()==Some(&'"') { cell.push('"'); chars.next(); } else { quote=!quote; }
        } else if !quote && (c=='\t' || c=='\n' || c=='\r') {
            row.push(json!(std::mem::take(&mut cell)));
            if c!='\t' { result.push(std::mem::take(&mut row)); if c=='\r' && chars.peek()==Some(&'\n') { chars.next(); } }
        } else { cell.push(c); }
    }
    row.push(json!(cell));
    if row.iter().any(|v|!text_value_empty(v)) { result.push(row); }
    result
}
fn text_value_empty(v: &Value) -> bool { text(v).trim().is_empty() }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn slots_follow_grade_boundaries_without_fixed_grade_groups() {
        let mut editor=blank_editor();
        editor.tables.insert("grades".into(),vec![vec![json!("任意年级"),json!(5),json!(1)]]);
        normalize_events(&mut editor);
        assert_eq!(slots(&editor),vec!["上午第1节前","上午第2节前","上午第3节前","上午第4节前","上午第5节前","下午第1节前"]);
        assert!(editor.tables["events"].iter().any(|row|row[0]=="上午第5节前"));
        editor.tables.insert("grades".into(),vec![vec![json!(""),json!(8),json!(8)]]);
        assert!(slots(&editor).is_empty());
    }
    #[test]
    fn shrinking_slots_removes_only_empty_placeholders_and_preserves_notes() {
        let mut editor=blank_editor();
        editor.tables.insert("grades".into(),vec![vec![json!("年级甲"),json!(3),json!(1)]]);
        editor.tables.insert("events".into(),vec![vec![json!("上午第4节前"),json!(""),json!("")],vec![json!("下午第2节前"),json!(15),json!("眼保健操")]]);
        normalize_events(&mut editor);
        assert_eq!(slots(&editor).len(),4);
        assert!(!editor.tables["events"].iter().any(|row|row[0]=="上午第4节前"));
        assert!(editor.tables["events"].iter().any(|row|row[0]=="下午第2节前" && row[2]=="眼保健操"));
        assert!(editor.tables["events"].iter().any(|row|row[0]=="上午第3节前"));
        editor.tables.insert("grades".into(),vec![vec![json!("甲"),json!(2),json!(1)],vec![json!("乙"),json!(5),json!(2)]]);
        assert_eq!(slots(&editor).len(),7);
    }
    #[test]
    fn incomplete_edits_do_not_invalidate_or_discard_existing_events() {
        let mut e=blank_editor();
        assert!(e.tables["events"].is_empty());
        e.tables.insert("grades".into(),vec![vec![json!("甲"),json!(" 4 "),json!(3)]]);
        normalize_events(&mut e);
        let before=e.tables["events"].clone();
        e.tables.get_mut("grades").unwrap()[0][1]=json!("");
        assert!(!grade_bounds_ready(&e));normalize_events(&mut e);
        assert_eq!(e.tables["events"],before);
        e.tables.get_mut("grades").unwrap()[0][1]=json!(3);
        e.tables.get_mut("grades").unwrap()[0][2]=json!(2);
        normalize_events(&mut e);
        assert!(e.tables["events"].iter().all(|r|slots(&e).contains(&event_position(&r[0]))));
    }
    #[test]
    fn customized_defaults_survive_shrinking_and_multiple_grades_share_maximum() {
        let mut e=blank_editor();e.tables.insert("grades".into(),vec![vec![json!("甲"),json!(4),json!(3)]]);
        normalize_events(&mut e);
        let row=e.tables.get_mut("events").unwrap().iter_mut().find(|r|r[0]=="下午第3节前").unwrap();row[2]=json!("学校自定活动");
        e.tables.get_mut("grades").unwrap()[0][2]=json!(2);normalize_events(&mut e);
        assert!(e.tables["events"].iter().any(|r|r[2]=="学校自定活动"));
        e.tables.get_mut("grades").unwrap().push(vec![json!("乙"),json!(4),json!(3)]);
        assert!(slots(&e).contains(&"下午第3节前".into()));
        let decoded:Editor=serde_json::from_value(serde_json::to_value(&e).unwrap()).unwrap();
        assert_eq!(decoded.automatic_events,e.automatic_events);
    }
    #[test]
    fn excel_clipboard_preserves_chinese_quotes_and_commas() {
        assert_eq!(tsv("七年级\t\"教师,甲\n备注\"\r\n八年级\t数学\r\n"),
                   vec![vec![json!("七年级"),json!("教师,甲\n备注")],vec![json!("八年级"),json!("数学")]]);
    }
}
