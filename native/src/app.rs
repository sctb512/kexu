use crate::{bridge::Bridge, model::*};
use gpui::{prelude::*, *};
use gpui_component::{Root, Theme, ThemeMode, Disableable, button::{Button, ButtonVariants}, input::{Input, InputEvent, InputState}};
use serde_json::{Value, json};
use std::{collections::HashMap, path::PathBuf, time::{Duration, Instant}};

const PAPER: u32 = 0xfffefa;
const CANVAS: u32 = 0xf4f2eb;
const GREEN: u32 = 0x365f53;
const LINE: u32 = 0xe0e1d8;
const TEXT: u32 = 0x292f2a;
const MUTED: u32 = 0x626c64;
actions!(kexu, [Undo, Redo, Cancel, Confirm, MoveLeft, MoveRight, MoveUp, MoveDown]);

#[derive(Clone)]
pub enum Intent {
    OpenSolver, CloseSolver, Nav(usize), Table(String), Page(i32), Manual, Add, EventSlot(usize), Discard, ObjectPage(i32), Remove(usize),
    Save(bool), Solve(String), Stop, Adopt, History(bool),
    View(String), Object(String), Day(usize), Cell(Value), Commit, Clear,
    Display, Flip(String), Density, SaveDisplay, Publish, ExportType(String), Index,
    Template(String), TemplateField(usize,usize,String), TemplateCell(usize,usize), SaveTemplate,
    Pick(String), Retry, Status, Close, Paste, Bulk, EditorUndo, Backup, Restore,
    MoreRules, BulkField, Rule(usize), Weight(usize), Core(String), Preset(usize), Diagnose(String),
}
#[derive(Clone)]
struct Moving { id: String, subject: String }
impl Render for Moving {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().px_4().py_2().bg(rgb(GREEN)).text_color(white()).rounded_md().child(self.subject.clone())
    }
}
enum ReplyKind {
    State, Import, Save, SolveStart, SolveProgress, Stop, Targets(u64), Preview(u64),
    Mutation, Display, Publish, Templates, TemplateImport, TemplatePreview, TemplateSave, TemplateValidated, Notice(String), Restore,
}
pub struct Workbench {
    focus: FocusHandle,
    bridge: Option<Bridge>,
    state: Value,
    editor: Option<Editor>,
    original: Option<Editor>,
    input_cache: HashMap<(String, usize, usize), Entity<InputState>>,
    subscriptions: Vec<Subscription>,
    search: Entity<InputState>,
    bulk_value: Entity<InputState>,
    field_index: usize,
    show_rules: bool,
    step: usize,
    solver_open: bool,
    table: String,
    page: usize,
    query: String,
    dirty: bool,
    busy: bool,
    notice: String,
    validation: Vec<Value>,
    confirmation: bool,
    candidate: Value,
    candidate_stale: bool,
    rules: Vec<Value>,
    core: Vec<Value>,
    solving: bool,
    solve_poll: Instant,
    sync_poll: Instant,
    sync_running: bool,
    sync_attempt: String,
    retry_count: usize,
    retry_at: Instant,
    view: String,
    object: String,
    object_page: usize,
    day: usize,
    source: Option<Lesson>,
    keyboard_cell: Option<(usize,usize)>,
    preview: Value,
    targets: HashMap<String, Vec<String>>,
    target_generation: u64,
    overlay: String,
    display: Value,
    exports: Vec<String>,
    include_index: bool,
    template_choices: HashMap<String, String>,
    template_kind: String,
    template: Value,
    template_preview: Value,
    mapping_field: String,
    requests: HashMap<u64, ReplyKind>,
    data_path: PathBuf,
    editor_undo: Option<Editor>,
    automation: Option<Value>,
    automation_index: usize,
    automation_started: Instant,
    pub audit: Vec<String>,
}
impl Workbench {
    pub fn new(window: &mut Window, cx: &mut Context<Self>, project: PathBuf, data_path: PathBuf, demo: bool, automation: Option<Value>) -> Self {
        window.set_window_title("课序 · 原生工作台");
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("搜索班级、教师或科目"));
        let bulk_value = cx.new(|cx| InputState::new(window, cx).placeholder("批量修改的新值"));
        let mut this = Self {
            focus: cx.focus_handle(), bridge: None, state: Value::Null, editor: None, original: None,
            input_cache: HashMap::new(), subscriptions: vec![], search: search.clone(), bulk_value,
            field_index: 4, show_rules: false, step: 0, solver_open:false, table: "courses".into(), page: 0, query: String::new(),
            dirty: false, busy: false, notice: "正在打开本地资料…".into(), validation: vec![], confirmation: false,
            candidate: Value::Null, candidate_stale: false, rules: vec![], core: vec![],
            solving: false, solve_poll: Instant::now(), sync_poll: Instant::now(), sync_running: false,
            sync_attempt: String::new(), retry_count: 0, retry_at: Instant::now(),
            view: "class".into(), object: String::new(), object_page:0, day: 0, source: None, keyboard_cell:None,
            preview: Value::Null, targets: HashMap::new(), target_generation: 0,
            overlay: String::new(), display: Value::Null,
            exports: vec!["all".into(),"class".into(),"teacher".into()], include_index: true,
            template_choices: HashMap::new(), template_kind: "class".into(), template: Value::Null,
            template_preview: Value::Null, mapping_field: "grid".into(), requests: HashMap::new(), data_path,
            editor_undo: None, automation, automation_index: 0, automation_started: Instant::now(), audit: vec![],
        };
        this.subscriptions.push(cx.subscribe(&search, |this, state, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                this.query = state.read(cx).value().to_string();
                this.page = 0;this.object_page=0;
                cx.notify();
            }
        }));
        match Bridge::start(&project, &this.data_path) {
            Ok(bridge) => {
                this.bridge = Some(bridge);
                this.send(if demo {"workbench.loadDemo"} else {"workbench.state"}, json!({}), ReplyKind::State, true);
            }
            Err(error) => this.notice = format!("{error:#}"),
        }
        cx.spawn(async move |view, cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(50)).await;
                if view.update(cx, |view,cx| { view.tick(cx); }).is_err() { break; }
            }
        }).detach();
        this
    }
    fn send(&mut self, method: &str, params: Value, kind: ReplyKind, blocking: bool) {
        if let Some(bridge)=self.bridge.as_mut() {
            let id=bridge.send(method, params);
            self.requests.insert(id, kind);
            if blocking { self.busy=true; }
        }
    }
    fn apply_state(&mut self, value: Value, reset_editor: bool) {
        self.state=value;
        self.display=self.state["display"].clone();
        if reset_editor {
            self.editor=serde_json::from_value(self.state["editor"].clone()).ok();
            self.original=self.editor.clone();
            self.input_cache.clear();
            self.dirty=false;
            self.rules=arr(&self.state["data"]["rules"]);
            self.core=arr(&self.state["data"]["coreSubjects"]);
        }
        if !self.state["data"]["pendingCandidate"].is_null() { self.candidate=self.state["data"]["pendingCandidate"].clone(); }
    }
    fn data(&self) -> &Value {
        if arr(&self.state["data"]["entries"]).is_empty() && self.state["previous"].is_object() && self.step==2 {
            &self.state["previous"]
        } else { &self.state["data"] }
    }
    fn lessons(&self)->Vec<Lesson> { parse(&self.data()["entries"]) }
    fn objects(&self)->Vec<Object> {
        match self.view.as_str() {
            "class"|"all"=>parse(&self.data()["classes"]),
            "teacher"=>parse(&self.data()["teachers"]),
            kind=>parse::<Object>(&self.data()["resources"]).into_iter().filter(|r|r.kind==kind).collect(),
        }
    }
    fn current_object(&self)->String {
        let objects=self.objects();
        if objects.iter().any(|o|o.id==self.object) {self.object.clone()} else {objects.first().map(|o|o.id.clone()).unwrap_or_default()}
    }
    fn times(&self)->Vec<Time> {
        let times=parse::<Time>(&self.data()["periodConfig"]["times"]);
        if self.view!="class" {return times;}
        let object=self.objects().into_iter().find(|o|o.id==self.current_object());
        let grade=object.map(|o|o.grade).unwrap_or_default();
        let config=arr(&self.data()["periodConfig"]["byGrade"]).into_iter().find(|p|text(&p["grade"])==grade).unwrap_or_default();
        let am=config["morning"].as_u64().unwrap_or(0) as usize;
        let pm=config["afternoon"].as_u64().unwrap_or(0) as usize;
        times.into_iter().filter(|time|time.session_period<=if time.session=="morning"{am}else{pm}).collect()
    }
    fn key(target: &Value)->String {
        target["targetId"].as_str().map(str::to_string).unwrap_or_else(||format!("{}:{}",target["targetDay"],target["targetPeriod"]))
    }
    fn refresh_targets(&mut self) {
        self.target_generation+=1;
        self.targets.clear();
        self.preview=Value::Null;
        let Some(source)=self.source.clone() else {return;};
        let lessons=self.lessons();
        let current=self.current_object();
        let mut cells=vec![];
        if self.view=="all" {
            for entry in &lessons {
                if entry.day==self.day {cells.push(json!({"targetId":entry.id,"targetDay":entry.day,"targetPeriod":entry.period}));}
            }
        } else {
            for time in self.times() {
                for day in 0..5 {
                    let entry=lessons.iter().find(|e|e.day==day && e.period==time.period && match self.view.as_str() {
                        "teacher"=>e.teacher_id==current,"class"=>e.class_id==current,_=>e.resource_id.as_deref()==Some(current.as_str()),
                    });
                    if entry.is_none() && self.view=="class" && current!=source.class_id {continue;}
                    cells.push(json!({"targetId":entry.map(|e|e.id.clone()),"targetDay":day,"targetPeriod":time.period}));
                }
            }
        }
        self.send("workbench.targets",json!({"source_id":source.id,"cells":cells,"explain":true}),ReplyKind::Targets(self.target_generation),false);
    }
    fn targets_pending(&self)->bool {
        self.requests.values().any(|kind|matches!(kind,ReplyKind::Targets(generation) if *generation==self.target_generation))
    }
    fn keyboard_move(&mut self, dx:isize, dy:isize, window:&mut Window, cx:&mut Context<Self>) {
        if self.step!=2 || self.solver_open || self.busy || !self.overlay.is_empty() {return;}
        let Some(source)=self.source.clone() else{return;};
        let (day,period)=self.keyboard_cell.unwrap_or((source.day,source.period));
        let times=self.times();
        let position=times.iter().position(|time|time.period==period).unwrap_or(0);
        let Some(time)=times.get(position.saturating_add_signed(dy).min(times.len().saturating_sub(1))) else{return;};
        let day=day.saturating_add_signed(dx).min(4);
        let period=time.period;
        let current=self.current_object();
        let entries=self.lessons();
        let target=entries.iter().find(|entry|entry.day==day && entry.period==period && match self.view.as_str(){
            "class"=>entry.class_id==current,"teacher"=>entry.teacher_id==current,
            "all"=>entry.class_id==source.class_id,_=>entry.resource_id.as_deref()==Some(current.as_str())});
        if target.is_none() && self.view=="class" && current!=source.class_id{return;}
        self.keyboard_cell=Some((day,period));
        if target.is_some_and(|entry|entry.id==source.id){return;}
        self.act(Intent::Cell(json!({"targetId":target.map(|entry|&entry.id),"targetDay":day,"targetPeriod":period})),window,cx);
    }
    fn sync_status(&self)->String {
        if self.sync_running {return "正在更新 Excel…".into();}
        match text(&self.state["binding"]["status"]).as_str() {
            "synced"=>"Excel 已同步","pending"=>"Excel 待更新","locked"=>"Excel 暂不可写",
            "conflict"=>"Excel 需处理","error"=>"Excel 更新失败","awaiting-schedule"=>"等待新课表",
            _=>"Excel 未保存",
        }.into()
    }
    fn tick(&mut self,cx:&mut Context<Self>) {
        let replies: Vec<_>=self.bridge.as_ref().map(|b|b.replies.try_iter().collect()).unwrap_or_default();
        for reply in replies {
            let kind=self.requests.remove(&reply.id);
            match reply.result {
                Err(error)=>{
                    self.audit.push(format!("error:{} {}",reply.id,error));self.notice=error;
                    if !matches!(kind,Some(ReplyKind::Targets(_)|ReplyKind::SolveProgress)) {self.busy=false;}
                    if matches!(kind,Some(ReplyKind::Publish)) {self.sync_running=false;}
                    if matches!(kind,Some(ReplyKind::SolveProgress)) {self.solving=false;}
                },
                Ok(value)=>{
                    match kind {
                        Some(ReplyKind::State)=>{
                            self.apply_state(value,true);self.busy=false;
                            self.candidate=self.state["data"]["pendingCandidate"].clone();
                            self.step=if !arr(&self.state["data"]["entries"]).is_empty(){2}else{0};
                            self.solver_open=self.candidate.is_object();
                            self.notice="资料已打开".into();
                        },
                        Some(ReplyKind::Import)=>{
                            self.editor=serde_json::from_value(value["editor"].clone()).ok();
                            self.validation=arr(&value["validation"]["rows"]);
                            self.dirty=true;self.input_cache.clear();self.busy=false;self.step=0;
                            self.notice="导入完成，可直接修改表格".into();
                        },
                        Some(ReplyKind::Save)=>{
                            self.validation=arr(&value["validation"]["rows"]);self.busy=false;
                            if value["confirmation"].is_object(){self.confirmation=true;self.overlay="confirm-save".into();}
                            else if value["state"].is_object(){
                                self.apply_state(value["state"].clone(),true);
                                self.candidate=self.state["data"]["pendingCandidate"].clone();
                                self.step=0;
                                self.overlay.clear();self.notice="数据已保存".into();
                            } else {self.notice="请先修正标出的错误".into();}
                        },
                        Some(ReplyKind::SolveStart)=>{self.busy=false;self.solving=true;self.notice="正在搜索，找到方案后可随时采用".into();},
                        Some(ReplyKind::SolveProgress)=>{
                            if value["candidate"].is_object(){self.candidate=value["candidate"].clone();}
                            self.solving=value["running"].as_bool().unwrap_or(false);
                            if value["error"].is_string(){self.notice=text(&value["error"]);}
                        },
                        Some(ReplyKind::Stop)=>{self.solving=false;self.busy=false;self.notice="已停止搜索，已找到的方案可继续采用".into();},
                        Some(ReplyKind::Targets(generation))=>{
                            if generation==self.target_generation {
                                for item in arr(&value){self.targets.insert(Self::key(&item),arr(&item["reasons"]).iter().map(text).collect());}
                            }
                        },
                        Some(ReplyKind::Preview(generation))=>{
                            if generation==self.target_generation {self.preview=value;}
                        },
                        Some(ReplyKind::Mutation)=>{
                            self.apply_state(value,false);self.busy=false;self.solving=false;self.sync_poll=Instant::now();
                            self.candidate=Value::Null;self.source=None;self.preview=Value::Null;self.targets.clear();
                            self.step=2;self.solver_open=false;self.notice="课表已保存".into();
                        },
                        Some(ReplyKind::Display)=>{
                            self.display=value["display"].clone();self.state["display"]=self.display.clone();
                            self.state["binding"]=value["binding"].clone();self.busy=false;self.overlay.clear();self.sync_poll=Instant::now();
                            self.notice="显示设置已保存".into();
                        },
                        Some(ReplyKind::Publish)=>{
                            self.state["binding"]=value;self.sync_running=false;self.busy=false;
                            self.overlay=if text(&self.state["binding"]["status"])=="synced"{String::new()}else{"status".into()};
                            self.notice=self.sync_status();
                            if text(&self.state["binding"]["status"])=="locked"{self.retry_at=Instant::now()+Duration::from_secs(3);}
                        },
                        Some(ReplyKind::TemplateImport)=>{
                            self.input_cache.clear();
                            self.template=value["template"].clone();self.template_preview=value["preview"].clone();
                            self.busy=false;self.overlay="template".into();
                        },
                        Some(ReplyKind::TemplateValidated)=>{
                            self.state["data"]["templates"]=value;
                            self.overlay="template".into();
                            self.send("exportTemplate.preview",json!({"templateId":self.template["id"],"renderData":true}),ReplyKind::TemplatePreview,true);
                        },
                        Some(ReplyKind::TemplatePreview)=>{self.template_preview=value;self.busy=false;},
                        Some(ReplyKind::Templates)|Some(ReplyKind::TemplateSave)=>{
                            self.state["data"]["templates"]=value;self.busy=false;self.overlay="publish".into();
                            self.send("workbench.state",json!({}),ReplyKind::Restore,false);
                        },
                        Some(ReplyKind::Notice(message))=>{self.busy=false;self.notice=format!("{message} {}",text(&value["path"]));},
                        Some(ReplyKind::Restore)=>{
                            if value["data"].is_object() && value["cancelled"].is_boolean(){
                                self.apply_state(value["data"].clone(),true);
                            } else {self.state["binding"]=value["binding"].clone();}
                            self.busy=false;
                        },
                        None=>{},
                    }
                    self.audit.push(format!("reply:{} {}",reply.id,self.notice));
                }
            }
            cx.notify();
        }
        if self.solving && self.solve_poll.elapsed()>Duration::from_millis(700)
            && !self.requests.values().any(|k|matches!(k,ReplyKind::SolveProgress)) {
            self.solve_poll=Instant::now();self.send("workbench.solveProgress",json!({}),ReplyKind::SolveProgress,false);
        }
        if !self.busy && !self.sync_running {
            let status=text(&self.state["binding"]["status"]);
            let revision=text(&self.state["binding"]["currentRevision"]);
            let retry=status=="locked" && self.retry_count<3 && Instant::now()>=self.retry_at;
            if (status=="pending" && revision!=self.sync_attempt && self.sync_poll.elapsed()>Duration::from_millis(450)) || retry {
                if retry {self.retry_count+=1;}
                self.sync_attempt=revision;self.sync_running=true;
                self.send("workbench.publish",json!({}),ReplyKind::Publish,false);cx.notify();
            }
        }
        self.automation_tick(cx);
    }
    pub fn act(&mut self, intent: Intent, window:&mut Window,cx:&mut Context<Self>) {
        if matches!(intent,Intent::OpenSolver|Intent::CloseSolver|Intent::Nav(_)|Intent::Cell(_)|Intent::Commit|Intent::Clear){self.focus.focus(window);}
        self.audit.push(format!("action:{}",self.audit.len()));
        match intent {
            Intent::OpenSolver=>{
                if self.dirty{self.notice="请先保存基础数据修改，再开始排课".into();return;}
                if arr(&self.state["data"]["classes"]).is_empty(){self.step=0;self.notice="请先导入并保存任课数据".into();return;}
                self.source=None;self.preview=Value::Null;self.targets.clear();self.solver_open=true;
            },
            Intent::CloseSolver=>{self.solver_open=false;},
            Intent::Nav(step)=>{if step!=0 && self.dirty{self.notice="请先保存当前数据修改".into();return;}if !self.busy && !self.solving{self.step=step;self.solver_open=false;self.query.clear();self.search.update(cx,|input,cx|input.set_value("",window,cx));self.page=0;self.input_cache.clear();}},
            Intent::Manual=>{if self.editor.is_some() && self.dirty{self.notice="请先保存当前修改，再新建数据".into();return;}self.editor=Some(blank_editor());self.step=0;self.dirty=true;self.input_cache.clear();},
            Intent::Table(table)=>{if let Some(editor)=&mut self.editor{normalize_events(editor);}self.table=table;self.page=0;self.input_cache.clear();},
            Intent::Page(delta)=>{self.page=self.page.saturating_add_signed(delta as isize);self.input_cache.clear();},
            Intent::Add=>{if let Some(editor)=&mut self.editor{self.editor_undo=Some(editor.clone());let mut row=vec![json!("");headers(&self.table).len()];if self.table=="events" { let available=slots(editor);if available.is_empty(){self.notice="请先填写年级及上午、下午节数".into();return;}row[0]=json!(available[0]); } editor.tables.entry(self.table.clone()).or_default().push(row);self.dirty=true;self.input_cache.clear();}},
            Intent::EventSlot(index)=>{if let Some(editor)=&mut self.editor{let available=slots(editor);if !available.is_empty(){if let Some(row)=editor.tables.get_mut("events").and_then(|rows|rows.get_mut(index)){let position=available.iter().position(|slot|row.first().map(event_position).as_ref()==Some(slot)).map(|n|(n+1)%available.len()).unwrap_or(0);row[0]=json!(available[position]);self.dirty=true;}}}},
            Intent::Remove(index)=>{if let Some(editor)=&mut self.editor{self.editor_undo=Some(editor.clone());if let Some(rows)=editor.tables.get_mut(&self.table){if index<rows.len(){rows.remove(index);}}normalize_events(editor);self.dirty=true;self.input_cache.clear();}},
            Intent::ObjectPage(delta)=>{self.object_page=self.object_page.saturating_add_signed(delta as isize);},
            Intent::Discard=>{self.overlay="discard".into();},
            Intent::EditorUndo=>{if let Some(editor)=self.editor_undo.take(){self.editor=Some(editor);self.dirty=true;self.input_cache.clear();}},
            Intent::Save(confirmed)=>{
                if let Some(editor)=&mut self.editor{
                    normalize_events(editor);
                    let payload=json!({"editor":editor,"commit":true,"confirmed":confirmed});
                    self.send("workbench.saveData",payload,ReplyKind::Save,true);
                }
            },
            Intent::Solve(mode)=>{
                if self.dirty{self.notice="请先保存任课或作息修改".into();return;}
                if self.solving || self.sync_running {return;}
                self.candidate=Value::Null;self.candidate_stale=false;self.solver_open=true;
                self.send("workbench.startSolve",json!({"mode":mode,"rules":self.rules,"subjects":self.core}),ReplyKind::SolveStart,true);
            },
            Intent::Stop=>self.send("workbench.cancelSolve",json!({}),ReplyKind::Stop,true),
            Intent::Adopt=>{if !self.candidate_stale {self.send("workbench.mutate",json!({"action":"accept"}),ReplyKind::Mutation,true);}},
            Intent::History(redo)=>self.send("workbench.mutate",json!({"action":if redo{"redo"}else{"undo"}}),ReplyKind::Mutation,true),
            Intent::View(view)=>{self.view=view;self.object_page=0;self.object.clear();self.query.clear();self.search.update(cx,|input,cx|input.set_value("",window,cx));self.refresh_targets();},
            Intent::Object(id)=>{self.object=id;self.refresh_targets();},
            Intent::Day(day)=>{self.day=day;self.refresh_targets();},
            Intent::Cell(target)=>{
                if let Some(source)=&self.source{
                    if target["targetId"].as_str()==Some(source.id.as_str()){self.source=None;self.targets.clear();self.preview=Value::Null;}
                    else {
                        let payload=json!({"sourceId":source.id,"targetId":target["targetId"],"targetDay":target["targetDay"],"targetPeriod":target["targetPeriod"]});
                        self.send("schedule.swapPreview",payload,ReplyKind::Preview(self.target_generation),false);
                    }
                }else if let Some(entry)=self.lessons().into_iter().find(|e|Some(e.id.as_str())==target["targetId"].as_str()){
                    self.keyboard_cell=Some((entry.day,entry.period));self.source=Some(entry);self.refresh_targets();
                }
            },
            Intent::Commit=>{
                if !self.solver_open && !self.solving && self.preview["valid"].as_bool()==Some(true){
                    self.send("workbench.mutate",json!({"action":"swap","sourceId":self.preview["source"]["id"],
                        "targetId":self.preview["target"]["id"],"targetDay":self.preview["targetDay"],"targetPeriod":self.preview["targetPeriod"]}),ReplyKind::Mutation,true);
                }
            },
            Intent::Clear=>{if self.solver_open {self.solver_open=false;}self.source=None;self.preview=Value::Null;self.targets.clear();self.target_generation+=1;},
            Intent::Display=>{self.display=self.state["display"].clone();self.overlay="display".into();},
            Intent::Flip(field)=>{let value=self.display[&field].as_bool().unwrap_or(true);self.display[&field]=json!(!value);},
            Intent::Density=>{self.display["density"]=json!(if text(&self.display["density"])=="detailed"{"compact"}else{"detailed"});},
            Intent::SaveDisplay=>self.send("workbench.saveDisplay",json!({"display":self.display}),ReplyKind::Display,true),
            Intent::Publish=>{self.overlay="publish".into();self.template_choices.clear();},
            Intent::ExportType(kind)=>{if self.exports.contains(&kind){self.exports.retain(|k|k!=&kind);}else{self.exports.push(kind);}},
            Intent::Index=>self.include_index=!self.include_index,
            Intent::Template(kind)=>{self.template_kind=kind;self.pick_file("template",window,cx);},
            Intent::TemplateField(row,column,field)=>{
                if matches!(field.as_str(),"grid"|"day"|"period"){
                    let key=match field.as_str(){"day"=>"dayLabelAnchor","period"=>"periodLabelAnchor",_=>"anchor"};
                    self.template["mapping"]["grid"][key]=json!(format!("{}{}",column_name(column),row+1));
                }
                else{self.template["mapping"]["fields"][&field]=json!(format!("{}{}",column_name(column),row+1));}
            },
            Intent::TemplateCell(row,column)=>self.act(Intent::TemplateField(row,column,self.mapping_field.clone()),window,cx),
            Intent::SaveTemplate=>{
                self.send("exportTemplate.save",json!({"template":self.template}),ReplyKind::TemplateSave,true);
            },
            Intent::Pick(kind)=>self.pick_file(&kind,window,cx),
            Intent::Retry=>{self.retry_count=0;self.sync_running=true;self.send("workbench.publish",json!({}),ReplyKind::Publish,false);},
            Intent::Status=>self.overlay="status".into(),
            Intent::Close=>self.overlay.clear(),
            Intent::Paste=>{
                if let Some(item)=cx.read_from_clipboard(){if let Some(text)=item.text(){
                    let mut rows=tsv(&text);let labels=headers(&self.table);
                    if rows.first().map(|row|row.iter().zip(&labels).filter(|(a,b)|crate::model::text(a)==**b).count()>=2).unwrap_or(false){rows.remove(0);}
                    if rows.iter().any(|r|r.len()>labels.len()){self.notice="粘贴列数超过当前表格，请先检查列顺序".into();}
                    else if let Some(editor)=&mut self.editor{self.editor_undo=Some(editor.clone());editor.tables.entry(self.table.clone()).or_default().extend(rows);normalize_events(editor);self.dirty=true;self.input_cache.clear();self.notice="已粘贴到表格末尾，保存时会校验".into();}
                }}
            },
            Intent::Bulk=>{
                let value=self.bulk_value.read(cx).value().to_string();
                if !value.trim().is_empty(){
                    if let Some(editor)=&mut self.editor {
                        self.editor_undo=Some(editor.clone());
                        for row in editor.tables.entry("courses".into()).or_default(){
                            if row.iter().map(text).collect::<Vec<_>>().join(" ").contains(&self.query){
                                row.resize(8,json!(""));row[self.field_index]=json!(value.trim());
                            }
                        }
                        self.dirty=true;self.input_cache.clear();
                    }
                }
            },
            Intent::Backup=>self.pick_file("backup",window,cx),
            Intent::Restore=>{self.overlay="restore-confirm".into();},
            Intent::MoreRules=>self.show_rules=!self.show_rules,
            Intent::BulkField=>{self.field_index=match self.field_index{4=>3,3=>2,2=>7,_=>4};},
            Intent::Rule(index)=>{if self.solving{return;}if let Some(rule)=self.rules.get_mut(index){rule["enabled"]=json!(!rule["enabled"].as_bool().unwrap_or(false));self.candidate_stale=true;}},
            Intent::Weight(index)=>{if self.solving{return;}if let Some(rule)=self.rules.get_mut(index){rule["weight"]=json!(match text(&rule["weight"]).as_str(){"low"=>"medium","medium"=>"high",_=>"low"});self.candidate_stale=true;}},
            Intent::Core(subject)=>{if self.solving{return;}if self.core.contains(&json!(subject)){self.core.retain(|v|text(v)!=subject);}else{self.core.push(json!(subject));}self.candidate_stale=true;},
            Intent::Preset(index)=>{
                if self.solving{return;}
                let ids: &[&str]=match index {1=>&["core_morning","core_double_periods","non_core_afternoon","subject_spread"],2=>&["daily_balance","unpopular_balance","avoid_three_consecutive","teacher_gaps"],_=>&["core_morning","core_double_periods","daily_balance","unpopular_balance","subject_spread"]};
                for rule in &mut self.rules{if rule["hard"]!=true{rule["enabled"]=json!(ids.contains(&text(&rule["id"]).as_str()));}}
                self.candidate_stale=true;
            },
            Intent::Diagnose(query)=>{self.step=0;self.table="courses".into();self.query=query;self.page=0;self.input_cache.clear();},
        }
        cx.notify();
    }
    fn pick_file(&mut self,kind:&str,_window:&mut Window,cx:&mut Context<Self>){
        if kind=="import" && self.dirty{self.notice="当前有未保存的修改，请先保存后再导入".into();cx.notify();return;}
        let save=matches!(kind,"template-download"|"template-with-rooms"|"publish"|"backup");
        let kind=kind.to_string();
        if save {
            let name=match kind.as_str(){"publish"=>"全部课表.xlsx","backup"=>"课序备份.paike-backup",_=>"课序排课数据模板.xlsx"};
            let receiver=cx.prompt_for_new_path(&self.data_path,Some(name));
            cx.spawn(async move |this,cx|{
                if let Ok(Ok(Some(path)))=receiver.await{let _=this.update(cx,|this,cx|{this.path_action(&kind,path,cx);});}
            }).detach();
        }else{
            let receiver=cx.prompt_for_paths(PathPromptOptions{files:true,directories:false,multiple:false,prompt:Some("选择课序文件".into())});
            cx.spawn(async move |this,cx|{
                if let Ok(Ok(Some(paths)))=receiver.await{if let Some(path)=paths.into_iter().next(){let _=this.update(cx,|this,cx|{this.path_action(&kind,path,cx);});}}
            }).detach();
        }
    }
    pub fn path_action(&mut self,kind:&str,path:PathBuf,cx:&mut Context<Self>){
        let extension=path.extension().and_then(|s|s.to_str()).unwrap_or("").to_ascii_lowercase();
        if (kind=="import" && extension!="xlsx") || (kind=="template" && extension!="xlsx" && extension!="xltx"){
            self.notice="请选择支持的 Excel 文件：导入使用 .xlsx，格式模板可用 .xlsx 或 .xltx".into();cx.notify();return;
        }
        match kind{
            "import"=>self.send("workbench.openImport",json!({"path":path}),ReplyKind::Import,true),
            "template-download"|"template-with-rooms"=>self.send("excel.createImportTemplate",json!({"filePath":path,"includeResources":kind=="template-with-rooms"}),ReplyKind::Notice("模板已保存".into()),true),
            "publish"=>{if self.exports.is_empty(){self.notice="请至少选择一种课表".into();}else{self.sync_running=true;self.send("workbench.publish",json!({"path":path,"templates":self.template_choices,"export_types":self.exports,"include_index":self.include_index}),ReplyKind::Publish,false);}},
            "template"=>self.send("exportTemplate.import",json!({"filePath":path,"exportType":self.template_kind}),ReplyKind::TemplateImport,true),
            "backup"=>self.send("backup.export",json!({"filePath":path}),ReplyKind::Notice("备份已保存".into()),true),
            "restore"=>{self.send("backup.restore",json!({"filePath":path}),ReplyKind::Restore,true);self.send("workbench.state",json!({}),ReplyKind::State,true);self.overlay.clear();},
            _=>{},
        }
        cx.notify();
    }
    fn button(&self,id:impl Into<SharedString>,label:impl Into<SharedString>,intent:Intent,primary:bool,cx:&Context<Self>)->Button {
        Button::new(id.into()).label(label).when(primary,|b|b.primary().bg(rgb(GREEN)))
            .disabled(self.busy && !matches!(intent,Intent::Close|Intent::CloseSolver|Intent::Stop))
            .on_click(cx.listener(move|this,_,window,cx|this.act(intent.clone(),window,cx)))
    }
    fn heading(&self,title:&str,detail:&str)->AnyElement{
        div().flex().flex_col().gap_1().mb_4()
            .child(div().text_2xl().font_weight(FontWeight::BOLD).child(title.to_string()))
            .child(div().text_sm().text_color(rgb(MUTED)).child(detail.to_string())).into_any_element()
    }
    fn input(&mut self,table:&str,row:usize,column:usize,value:String,window:&mut Window,cx:&mut Context<Self>)->Entity<InputState>{
        let key=(table.to_string(),row,column);
        if let Some(entity)=self.input_cache.get(&key){return entity.clone();}
        let input=cx.new(|cx|InputState::new(window,cx).default_value(value));
        let owned=table.to_string();
        self.subscriptions.push(cx.subscribe(&input,move|this,input,event:&InputEvent,cx|{
            if matches!(event,InputEvent::Change){
                if let Some(editor)=&mut this.editor{
                    let rows=editor.tables.entry(owned.clone()).or_default();
                    if let Some(cells)=rows.get_mut(row){
                        cells.resize(cells.len().max(column+1),json!(""));
                        cells[column]=json!(input.read(cx).value().to_string());
                        this.dirty=true;this.validation.clear();
                        if owned=="grades"{normalize_events(editor);}
                    }
                }
                cx.notify();
            }
        }));
        self.input_cache.insert(key,input.clone());input
    }
    fn welcome(&self,cx:&Context<Self>)->AnyElement{
        let saved=!arr(&self.state["data"]["classes"]).is_empty();
        div().w_full().max_w(px(920.)).mx_auto().py_8().flex().flex_col().gap_6()
            .child(self.heading(if saved{"数据已准备好，生成第一份课表"}else{"从一份任课表开始"},"导入一次，在课序中完成排课与后续调整。"))
            .child(div().flex().gap_3().children(["① 导入任课数据","② 检查数据与作息","③ 生成课表"].into_iter().enumerate().map(|(i,label)|div().flex_1().py_3().border_b_2().border_color(rgb(if (saved && i==2)||(!saved&&i==0){GREEN}else{LINE})).text_color(rgb(MUTED)).child(label))))
            .child(div().text_sm().text_color(rgb(MUTED)).child(if saved {"数据已保存，可随时到基础数据修改，随后开始排课。"}else{"模板包含学期与作息、课程与任课。班级自动识别，教室和场地按需填写。"}))
            .child(div().flex().gap_2()
                .when(saved,|row|row.child(self.button("guide-solve","开始排课",Intent::OpenSolver,true,cx)))
                .when(!saved,|row|row.child(self.button("guide-import","导入 Excel",Intent::Pick("import".into()),true,cx)))
                .child(self.button("guide-template","下载模板",Intent::Pick("template-download".into()),false,cx))
                .child(self.button("guide-data",if saved{"检查基础数据"}else{"手动录入"},if saved{Intent::Nav(0)}else{Intent::Manual},false,cx)))
            .into_any_element()
    }
    fn preparation(&mut self,window:&mut Window,cx:&mut Context<Self>)->AnyElement{
        let mut page=div().flex().flex_col().gap_3().w_full()
            .child(self.heading("基础数据","导入后可直接编辑任课与作息，保存后按需排课。"))
            .child(div().flex().gap_2()
                .child(self.button("import","导入 Excel",Intent::Pick("import".into()),true,cx))
                .child(self.button("download","下载模板",Intent::Pick("template-download".into()),false,cx))
                .child(self.button("download-room","含场地模板",Intent::Pick("template-with-rooms".into()),false,cx))
                .child(self.button("manual","手动录入",Intent::Manual,false,cx)));
        if self.editor.is_none(){return self.welcome(cx);}
        if !self.dirty && !arr(&self.state["data"]["classes"]).is_empty(){
            let data=&self.state["data"];
            page=page.child(div().p_3().bg(rgb(0xe9f3ed)).rounded_md().flex().items_center().justify_between()
                .child(format!("已保存 {} 个班 · {} 名教师 · {} 节周课时",arr(&data["classes"]).len(),arr(&data["teachers"]).len(),arr(&data["assignments"]).iter().map(|a|a["weeklyHours"].as_u64().unwrap_or(0)).sum::<u64>()))
                .child(self.button("start-after-save",if arr(&data["entries"]).is_empty(){"开始排课"}else{"调整后重新排课"},Intent::OpenSolver,true,cx)));
        }
        if arr(&self.state["data"]["entries"]).is_empty() && !self.state["previous"].is_object(){
            page=page.child(div().py_2().text_sm().text_color(rgb(GREEN)).child(if self.dirty{"① 录入任课数据  →  ② 检查并保存数据  →  ③ 生成课表"}else{"① 任课已保存  →  ② 检查数据与作息  →  ③ 开始排课"}));
        }
        let tables=[("courses","课程与任课"),("term","学校与学期"),("grades","年级课节数"),("daily","每日作息"),("events","课前与课间"),("resources","教室与场地")];
        page=page.child(div().flex().gap_2().children(tables.into_iter().map(|(key,label)|self.button(
            format!("table-{key}"),label,Intent::Table(key.into()),self.table==key,cx))));
        if !self.validation.is_empty(){
            let errors=self.validation.iter().filter(|r|r["status"]=="error").count();
            page=page.child(div().p_3().rounded_md().bg(rgb(if errors>0{0xfae6df}else{0xe9f3ed})).text_sm()
                .child(format!("{} 项错误 · {} 项提醒",errors,self.validation.iter().filter(|r|r["status"]=="warning").count()))
                .children(self.validation.iter().filter(|r|r["status"]!="passed").take(8).map(|row|{
                    div().py_1().child(format!("{} {} {}",text(&row["sheet"]),text(&row["sourceCell"]),text(&row["message"])))
                })));
        }
        let table=self.table.clone();
        let bounds_ready=grade_bounds_ready(self.editor.as_ref().unwrap());
        let available_slots=slots(self.editor.as_ref().unwrap());
        if table=="events" {
            let invalid=self.editor.as_ref().unwrap().tables.get("events").into_iter().flatten().filter(|row|!available_slots.contains(&row.first().map(event_position).unwrap_or_default()) && row.iter().skip(1).any(|v|!text(v).trim().is_empty())).count();
            page=page.child(div().text_sm().text_color(rgb(if bounds_ready && invalid>0{0xa04d3d}else{MUTED})).child(if !bounds_ready{"请先完整填写各年级上午、下午节数。已有安排暂时保留，填写完整后再校验。".into()}else if invalid>0{format!("{} 条已填写安排超出当前全校作息，备注已保留，请换位置或删除后保存。",invalid)}else{format!("可选 {} 个位置，按所有年级实际上午、下午节数生成。同一位置可添加多条不同安排。",available_slots.len())}));
        }
        let rows=self.editor.as_ref().unwrap().tables.get(&table).cloned().unwrap_or_default();
        let filtered:Vec<_>=rows.into_iter().enumerate().filter(|(_,row)|table!="courses" || row.iter().map(text).collect::<Vec<_>>().join(" ").contains(&self.query)).collect();
        let count=filtered.len();
        self.page=self.page.min(count.saturating_sub(1)/20);
        let shown:Vec<_>=filtered.into_iter().skip(self.page*20).take(20).collect();
        let headers=headers(&table);
        let width=if table=="courses"{145.}else if table=="term"||table=="daily"{300.}else{240.};
        let mut grid=div().flex().flex_col().min_w(px(width*headers.len() as f32+70.))
            .child(div().flex().bg(rgb(0xeeefe7)).py_2().child(div().w(px(40.)).child("行"))
                .children(headers.iter().map(|label|div().w(px(width)).px_2().text_sm().font_weight(FontWeight::SEMIBOLD).child(label.to_string()))));
        for (index,row) in shown{
            let mut line=div().flex().items_center().py_1().border_b_1().border_color(rgb(LINE))
                .child(div().w(px(40.)).text_xs().text_color(rgb(MUTED)).child(format!("{}",index+1)));
            for (column,_) in headers.iter().enumerate(){
                let value=row.get(column).map(text).unwrap_or_default();
                let readonly=column==0 && matches!(table.as_str(),"term"|"daily"|"events");
                if readonly{if table=="events"{line=line.child(div().w(px(width)).child(self.button(format!("slot-{index}"),if !bounds_ready{format!("{} · 待确认",value)}else if available_slots.contains(&event_position(&json!(value))){format!("{} · 换位置",value)}else{format!("{} · 超出作息",value)},Intent::EventSlot(index),false,cx).disabled(self.busy || !bounds_ready)));}else{line=line.child(div().w(px(width)).px_2().text_sm().child(value));}}
                else{
                    let input=self.input(&table,index,column,value,window,cx);
                    line=line.child(div().w(px(width)).px_1().child(Input::new(&input).disabled(self.busy)));
                }
            }
            if !matches!(table.as_str(),"term"|"daily"){
                line=line.child(self.button(format!("remove-{index}"),"删除",Intent::Remove(index),false,cx));
            }
            grid=grid.child(line);
        }
        let search=Input::new(&self.search);
        page=page.child(div().flex().gap_2().items_center().child(div().w(px(300.)).child(search))
            .when(!matches!(table.as_str(),"term"|"daily"),|bar|bar
                .child(self.button("add","添加一行",Intent::Add,false,cx))
                .child(self.button("paste","粘贴 Excel 多行",Intent::Paste,false,cx)))
            .child(self.button("undo-edit","撤销表格修改",Intent::EditorUndo,false,cx))
            .when(self.dirty,|row|row.child(self.button("discard","放弃未保存修改",Intent::Discard,false,cx))));
        if table=="courses"{
            page=page.child(div().flex().gap_2().items_center()
                .child(self.button("bulk-field",format!("批量字段：{}",headers[self.field_index]),Intent::BulkField,false,cx))
                .child(div().w(px(220.)).child(Input::new(&self.bulk_value)))
                .child(self.button("bulk","应用到筛选结果",Intent::Bulk,false,cx)));
        }
        page.child(div().id("editor-grid").overflow_x_scroll().border_1().border_color(rgb(LINE)).rounded_md().bg(rgb(PAPER)).child(grid))
            .child(div().flex().items_center().justify_between()
                .child(div().flex().gap_2().items_center()
                    .child(self.button("prev-data","上一页",Intent::Page(-1),false,cx))
                    .child(format!("{} / {} 页 · {} 行",self.page+1,count.div_ceil(20).max(1),count))
                    .child(self.button("next-data","下一页",Intent::Page(1),false,cx)))
                .child(self.button("save","保存数据",Intent::Save(false),true,cx)))
            .into_any_element()
    }
    fn solve_page(&self,cx:&mut Context<Self>)->AnyElement{
        let mut page=div().flex().flex_col().gap_4().max_w(px(960.)).w_full()
            .child(self.heading("自动排课","先找到合法方案，再改善上午、连堂和教师负担等偏好。"))
            .child(div().flex().gap_2().children(["日常排课","主科优先","教师均衡"].into_iter().enumerate()
                .map(|(i,label)|self.button(format!("preset-{i}"),label,Intent::Preset(i),false,cx))));
        page=page.child(self.button("more-rules",if self.show_rules{"收起详细规则"}else{"详细规则"},Intent::MoreRules,false,cx));
        if self.show_rules {
        let rule_buttons=div().flex().flex_wrap().gap_2().children(arr(&self.state["data"]["subjects"]).into_iter().map(|subject|{
            let name=text(&subject);self.button(format!("core-{name}"),format!("{} {}",if self.core.contains(&subject){"✓"}else{"○"},name),Intent::Core(name),false,cx)
        }));
        page=page.child(div().text_sm().text_color(rgb(MUTED)).child("上午优先与连堂科目")).child(rule_buttons);
        page=page.child(div().flex().flex_col().gap_1().children(self.rules.iter().enumerate().filter(|(_,r)|r["hard"]!=true).map(|(index,rule)|{
            div().flex().gap_2().items_center()
                .child(self.button(format!("rule-{index}"),format!("{} {}",if rule["enabled"]==true{"✓"}else{"○"},text(&rule["label"])),Intent::Rule(index),false,cx))
                .child(self.button(format!("weight-{index}"),match text(&rule["weight"]).as_str(){"high"=>"高","low"=>"低",_=>"中"},Intent::Weight(index),false,cx))
        })));
        }
        if self.candidate.is_object(){
            let valid=self.candidate["candidate"]==true;
            let mut result=div().p_4().bg(rgb(PAPER)).border_1().border_color(rgb(LINE)).rounded_md().flex().flex_col().gap_2()
                .child(div().font_weight(FontWeight::BOLD).child(if self.candidate_stale{"规则已变化，请重新生成"}else if valid{"找到可用方案"}else{"本次未生成课表"}));
            if valid {
                result=result.child(format!("{}/{} 节 · {} 项硬冲突 · 变动 {} 节",
                    self.candidate["quality"]["scheduled"],self.candidate["quality"]["total"],
                    self.candidate["quality"]["hardConflicts"],self.candidate["changedLessons"].as_u64().map(|n|n.to_string()).unwrap_or_else(||"—".into())))
                    .child(format!("主科上午 {}% · 已保留 {} 节",self.candidate["quality"]["morningCoreRate"],self.candidate["frozenLessons"].as_u64().unwrap_or(0)));
                for change in arr(&self.candidate["changes"]).into_iter().take(8){
                    result=result.child(div().text_sm().text_color(rgb(MUTED)).child(format!("{} {} {} → {}",
                        text(&change["className"]),text(&change["subject"]),change["removed"],change["added"])));
                }
                if !self.candidate_stale{result=result.child(self.button("adopt","采用此方案",Intent::Adopt,true,cx));}
            }else{
                for message in arr(&self.candidate["messages"]){result=result.child(text(&message));}
                for diagnosis in arr(&self.candidate["diagnostics"]){
                    result=result.child(self.button(format!("diagnostic-{}",text(&diagnosis["query"])),"检查相关数据",Intent::Diagnose(text(&diagnosis["query"])),false,cx));
                }
            }
            page=page.child(result);
        }
        page.child(div().flex().gap_2()
            .when(self.solving,|row|row.child(self.button("stop","停止搜索",Intent::Stop,false,cx)))
            .when(!self.solving,|row|row
                .child(self.button("solve","生成课表",Intent::Solve("quick".into()),true,cx))
                .child(self.button("local","局部重排",Intent::Solve("local".into()),false,cx))
                .child(self.button("optimize","继续优化",Intent::Solve("optimize".into()),false,cx))))
            .into_any_element()
    }
    fn lesson_cell(&self,entry:Option<&Lesson>,day:usize,period:usize,outside:bool,target_class:Option<&str>,cx:&mut Context<Self>)->AnyElement{
        let target=json!({"targetId":entry.map(|e|&e.id),"targetDay":day,"targetPeriod":period});
        let other_empty=entry.is_none() && target_class.is_some_and(|class|self.source.as_ref().is_some_and(|source|class!=source.class_id));
        let is_source=entry.is_some_and(|e|self.source.as_ref().is_some_and(|s|s.id==e.id));
        let legal=self.targets.get(&Self::key(&target)).is_some_and(|reasons|reasons.is_empty());
        let color=if is_source{GREEN}else if legal{0xe5f2e9}else{PAPER};
        let intent=Intent::Cell(target.clone());
        let mut cell=div().id(SharedString::from(format!("cell-{day}-{period}-{}",entry.map(|e|e.id.as_str()).unwrap_or("empty"))))
            .w_full().h_full().min_h(px(if text(&self.display["density"])=="detailed"{80.}else{58.}))
            .flex().flex_col().justify_center().items_center().px_2().gap_1()
            .bg(rgb(color)).text_color(rgb(if is_source{0xffffff}else{TEXT})).border_r_1().border_b_1().border_color(rgb(LINE))
            .child(div().font_weight(FontWeight::SEMIBOLD).child(entry.map(|e|e.subject.clone()).unwrap_or_else(||if outside{"不排".into()}else{"—".into()})));
        if let Some(entry)=entry{
            if self.view=="teacher" && self.display["className"]!=false{
                cell=cell.child(div().text_xs().child(entry.class_name.clone()));
            }else if self.view!="teacher" && self.display["teacher"]!=false{
                cell=cell.child(div().text_xs().child(entry.teacher_name.clone()));
            }
            if self.view!="class" && self.view!="teacher" && self.view!="all" && self.display["className"]!=false{
                cell=cell.child(div().text_xs().child(entry.class_name.clone()));
            }
            if let Some(name)=&entry.resource_name{
                let resources=parse::<Object>(&self.data()["resources"]);
                let resource=resources.iter().find(|r|Some(r.id.as_str())==entry.resource_id.as_deref());
                let kind=resource.map(|r|r.kind.as_str()).unwrap_or("classroom");
                if self.display[kind]!=false && self.view!="classroom" && self.view!="venue"{
                    cell=cell.child(div().text_xs().child(name.clone()));
                }
            }
            let moving=Moving{id:entry.id.clone(),subject:entry.subject.clone()};
            cell=cell.on_drag(moving,|item:&Moving,_,_,cx|cx.new(|_|item.clone()));
        }
        if !outside && !other_empty && (!self.busy) && !self.solving && !arr(&self.state["data"]["entries"]).is_empty() {
            cell=cell.cursor_pointer().on_click(cx.listener(move|this,_,window,cx|this.act(intent.clone(),window,cx)));
            cell=cell.on_drop(cx.listener(move|this,moving:&Moving,window,cx|{
                if this.source.as_ref().map(|source|source.id.as_str())!=Some(moving.id.as_str()){
                    this.source=this.lessons().into_iter().find(|e|e.id==moving.id);
                    this.keyboard_cell=this.source.as_ref().map(|source|(source.day,source.period));
                    this.refresh_targets();
                }
                this.act(Intent::Cell(target.clone()),window,cx);
            }));
        }
        cell.into_any_element()
    }
    fn adjustment(&self,cx:&mut Context<Self>)->AnyElement{
        let data=self.data();
        let lessons=self.lessons();
        let objects=self.objects();
        let selected=self.current_object();
        let times=self.times();
        let mut page=div().flex().flex_col().gap_3()
            .child(div().flex().items_center().justify_between()
                .child(self.heading(&text(&data["scheduleTitle"]),&format!("{} · {}",text(&data["schoolName"]),text(&data["termTitle"]))))
                .child(div().flex().gap_2()
                    .child(self.button("undo","撤销",Intent::History(false),false,cx).disabled(self.busy || self.solving || self.state["canUndo"]!=true))
                    .child(self.button("redo","恢复",Intent::History(true),false,cx).disabled(self.busy || self.solving || self.state["canRedo"]!=true))
                    .child(self.button("publish",if self.state["binding"]["status"]=="unbound" || self.state["binding"].is_null(){"保存到 Excel"}else{"Excel 文件选项"},Intent::Publish,false,cx))));
        page=page.child(div().flex().gap_2().items_center()
            .children([("class","班级"),("teacher","教师"),("all","全校"),("classroom","教室"),("venue","场地")].map(|(kind,label)|self.button(
                format!("view-{kind}"),label,Intent::View(kind.into()),self.view==kind,cx)))
            .child(self.button("display","课表显示",Intent::Display,false,cx))
            .child(div().w(px(240.)).child(Input::new(&self.search))));
        let matching:Vec<_>=objects.into_iter().filter(|o|format!("{} {}",o.grade,o.name).contains(&self.query)).collect();
        if self.view!="all"{
            let object_page=self.object_page.min(matching.len().saturating_sub(1)/12);
            if matching.len()>12 {page=page.child(div().flex().gap_2().items_center().child(self.button("objects-prev","上一组",Intent::ObjectPage(-1),false,cx)).child(format!("第 {} / {} 组 · 共 {} 项，可搜索名称",object_page+1,matching.len().div_ceil(12),matching.len())).child(self.button("objects-next","下一组",Intent::ObjectPage(1),false,cx)));}
            page=page.child(div().flex().gap_2().flex_wrap().children(matching.iter().skip(object_page*12).take(12).map(|object|self.button(
                format!("object-{}",object.id),if !object.grade.is_empty() && !object.name.contains(&object.grade){format!("{} {}",object.grade,object.name)}else{object.name.clone()},Intent::Object(object.id.clone()),selected==object.id,cx))));
        }else{
            page=page.child(div().flex().gap_2().children(DAYS.into_iter().enumerate().map(|(index,label)|self.button(
                format!("day-{index}"),label,Intent::Day(index),self.day==index,cx))));
        }
        if self.view=="teacher"{
            if let Some(teacher)=arr(&data["teachers"]).into_iter().find(|t|text(&t["id"])==selected){
                page=page.child(div().text_sm().text_color(rgb(MUTED)).child(format!("{} · 主要任教：{} · {}",
                    text(&teacher["name"]),arr(&teacher["mainGrades"]).iter().map(text).collect::<Vec<_>>().join("、"),
                    arr(&teacher["mainClasses"]).iter().map(text).collect::<Vec<_>>().join("、"))));
            }
        }
        if arr(&self.state["data"]["entries"]).is_empty(){
            page=page.child(div().p_2().bg(rgb(0xfaf2df)).child("基础数据已修改，下方是上次课表。采用新方案后可继续调课。"));
        }
        let mut grid=div().flex().flex_col().w_full().min_w(px(760.)).border_1().border_color(rgb(LINE)).rounded_md().bg(rgb(PAPER));
        if self.view=="all"{
            grid=grid.child(div().flex().bg(rgb(0xeeefe7)).h_12()
                .child(div().w(px(150.)).flex_shrink_0().p_2().child("班级"))
                .children(times.iter().map(|time|div().flex_1().p_2().text_sm().child(format!("第{}节\n{}–{}",time.period,time.start,time.end)))));
            for object in matching.iter().take(100){
                let mut row=div().flex().child(div().w(px(150.)).flex_shrink_0().p_2().text_sm().child(object.name.clone()));
                let config=arr(&data["periodConfig"]["byGrade"]).into_iter().find(|p|text(&p["grade"])==object.grade).unwrap_or_default();
                for time in &times{
                    let limit=config[if time.session=="morning"{"morning"}else{"afternoon"}].as_u64().unwrap_or(0) as usize;
                    let entry=lessons.iter().find(|e|e.class_id==object.id && e.day==self.day && e.period==time.period);
                    row=row.child(div().flex_1().child(self.lesson_cell(entry,self.day,time.period,time.session_period>limit,Some(&object.id),cx)));
                }
                grid=grid.child(row);
            }
        }else{
            grid=grid.child(div().flex().h_10().bg(rgb(0xeeefe7))
                .child(div().w(px(150.)).flex_shrink_0().p_2().child("节次 / 时间"))
                .children(DAYS.into_iter().map(|day|div().flex_1().text_center().p_2().child(day))));
            for time in &times{
                let mut label=div().w(px(150.)).flex_shrink_0().p_2().text_sm().flex().flex_col().gap_1().bg(rgb(0xf8f7f0))
                    .child(format!("{}第{}节",if time.session=="morning"{"上午"}else{"下午"},time.session_period))
                    .child(format!("{}–{}",time.start,time.end));
                if self.display["bellNotes"]!=false{label=label.child(div().text_xs().text_color(rgb(MUTED)).child(time.before_label.clone()));}
                let mut row=div().flex().child(label);
                for day in 0..5{
                    let entry=lessons.iter().find(|e|e.day==day && e.period==time.period && match self.view.as_str(){
                        "teacher"=>e.teacher_id==selected,"class"=>e.class_id==selected,_=>e.resource_id.as_deref()==Some(selected.as_str()),
                    });
                    row=row.child(div().flex_1().child(self.lesson_cell(entry,day,time.period,false,if self.view=="class"{Some(selected.as_str())}else{None},cx)));
                }
                grid=grid.child(row);
            }
        }
        let mut layout=div().flex().gap_4().items_start().child(div().flex_1().min_w_0().id("timetable-scroll").overflow_x_scroll().child(grid));
        if let Some(source)=&self.source{
            let mut inspector=div().w(px(245.)).flex_shrink_0().p_4().rounded_md().bg(rgb(PAPER)).border_1().border_color(rgb(LINE)).flex().flex_col().gap_3()
                .child(div().font_weight(FontWeight::BOLD).child("调整预览"))
                .child(format!("{} · {}",source.class_name,source.subject))
                .child(format!("{} 第{}节 · {}",DAYS[source.day],source.period,source.teacher_name))
                .child(self.button("clear","取消选择",Intent::Clear,false,cx));
            if self.preview.is_object(){
                if self.preview["valid"]==true{
                    inspector=inspector.child(format!("→ {} 第{}节",DAYS[self.preview["targetDay"].as_u64().unwrap_or(0) as usize],self.preview["targetPeriod"]))
                        .children(arr(&self.preview["impacts"]).iter().map(|item|div().text_sm().child(text(&item["label"]))))
                        .child(self.button("commit","确认调整",Intent::Commit,true,cx));
                }else{inspector=inspector.child(div().text_sm().text_color(rgb(0x8c451a)).child(arr(&self.preview["reasons"]).iter().map(text).collect::<Vec<_>>().join("；")));}
            }else{inspector=inspector.child(div().text_sm().text_color(rgb(MUTED)).child(if self.targets_pending(){"正在检查可换位置…"}else{"浅青色为可换目标。可切换年级、班级或教师，点其他课程查看原因。"}));}
            layout=layout.child(inspector);
        }
        page.child(layout).into_any_element()
    }
    fn modal(&mut self,window:&mut Window,cx:&mut Context<Self>)->AnyElement{
        let kind=self.overlay.clone();
        let mut card=div().flex().flex_col().gap_4().w(px(if kind=="template"{940.}else{590.}))
            .p_5().rounded_lg().bg(rgb(PAPER)).border_1().border_color(rgb(LINE)).shadow_lg();
        let title=match kind.as_str(){"display"=>"课表显示","publish"=>"保存与管理 Excel","template"=>"Excel 模板映射","status"=>"Excel 文件状态","confirm-save"=>"确认更新排课数据","restore-confirm"=>"恢复资料","exit"=>"退出课序",_=>"资料与备份"};
        card=card.child(div().flex().justify_between().items_center().child(div().text_xl().child(title))
            .child(self.button("modal-close","关闭",Intent::Close,false,cx)));
        match kind.as_str(){
            "display"=>{
                card=card.child(div().text_sm().text_color(rgb(MUTED)).child("科目、节次与时间始终展示，其他内容可由学校选择。"));
                for (field,label) in [("teacher","任课教师"),("className","上课班级"),("classroom","行政教室"),("venue","专用场地"),("bellNotes","课前与课间备注")]{
                    card=card.child(self.button(format!("display-{field}"),format!("{} {label}",if self.display[field]!=false{"✓"}else{"○"}),Intent::Flip(field.into()),false,cx));
                }
                card=card.child(self.button("density",format!("密度：{}",if text(&self.display["density"])=="detailed"{"详细"}else{"简洁"}),Intent::Density,false,cx))
                    .child(self.button("display-save","保存显示设置",Intent::SaveDisplay,true,cx));
            },
            "publish"=>{
                card=card.child(div().text_sm().child("一份 Excel，按对象生成工作表。全校总课表保留一张。"));
                for (kind,label) in [("all","全校总课表"),("class","班级课表"),("teacher","教师课表"),("classroom","教室课表"),("venue","场地课表")]{
                    let templates=arr(&self.state["data"]["templates"]);
                    let chosen=self.template_choices.get(kind).cloned().unwrap_or_default();
                    let mut row=div().flex().flex_col().gap_2()
                        .child(self.button(format!("export-{kind}"),format!("{} {label}",if self.exports.contains(&kind.into()){"✓"}else{"○"}),Intent::ExportType(kind.into()),false,cx));
                    if self.exports.contains(&kind.into()){
                        let owned=kind.to_string();
                        row=row.child(div().flex().gap_2().flex_wrap()
                            .child(Button::new(SharedString::from(format!("default-{kind}"))).label("软件默认格式").when(chosen.is_empty(),|b|b.primary())
                                .on_click(cx.listener(move|this,_,_,cx|{this.template_choices.remove(&owned);cx.notify();})))
                            .children(templates.into_iter().filter(|t|t["active"]==true && t["exportType"]==kind).map(|template|{
                                let id=text(&template["id"]);let key=kind.to_string();
                                Button::new(SharedString::from(format!("choice-{id}"))).label(text(&template["name"])).when(chosen==id,|b|b.primary())
                                    .on_click(cx.listener(move|this,_,_,cx|{this.template_choices.insert(key.clone(),id.clone());cx.notify();}))
                            }))
                            .child(self.button(format!("upload-{kind}"),"上传模板",Intent::Template(kind.into()),false,cx)));
                    }
                    card=card.child(row);
                }
                card=card.child(self.button("index",format!("{} 可点击课表目录",if self.include_index{"✓"}else{"○"}),Intent::Index,false,cx))
                    .child(self.button("bind","选择位置并保存",Intent::Pick("publish".into()),true,cx).disabled(self.busy || self.exports.is_empty()));
            },
            "status"=>{
                card=card.child(self.sync_status()).child(div().text_sm().child(text(&self.state["binding"]["path"])))
                    .child(format!("上次写入 {}",text(&self.state["binding"]["updatedAt"])))
                    .child(div().text_sm().text_color(rgb(0x8c451a)).child(text(&self.state["binding"]["message"])))
                    .child(div().flex().gap_2().child(self.button("retry","重试同步",Intent::Retry,true,cx))
                        .child(self.button("rebind","改选发布位置",Intent::Publish,false,cx))
                        .child(Button::new("reveal").label("查看文件位置").on_click(cx.listener(|this,_,_,cx|{
                            let path=PathBuf::from(text(&this.state["binding"]["path"]));if path.exists(){cx.reveal_path(&path);}
                        }))));
            },
            "discard"=>{card=card.child("放弃当前未保存的表格修改？已保存的任课和课表会保留。")
                .child(Button::new("discard-confirm").label("放弃修改").on_click(cx.listener(|this,_,_,cx|{this.editor=this.original.clone();this.dirty=false;this.validation.clear();this.input_cache.clear();this.overlay.clear();cx.notify();})));},
            "confirm-save"=>{card=card.child("保存后将校验新任课。涉及任课或作息变化时保留上次课表，并优先尝试局部重排。")
                .child(self.button("confirm-save","确认保存",Intent::Save(true),true,cx));},
            "restore-confirm"=>{card=card.child("恢复备份会替换当前资料。建议先保存一份当前备份。")
                .child(self.button("backup-first","先备份",Intent::Backup,false,cx))
                .child(self.button("restore-file","选择备份并恢复",Intent::Pick("restore".into()),true,cx));},
            "exit"=>{card=card.child("有未保存的数据或未完成的文件同步。已保存的课表会在下次启动时恢复。")
                .child(Button::new("quit-confirm").label("仍然退出").on_click(|_,_,cx|cx.quit()));},
            "template"=>{
                card=card.child(div().text_sm().child("选择要映射的字段，再点击预览单元格。星期和节次区域按锚点自动扩展。"));
                let name=text(&self.template["name"]);
                let name_input=self.template_input("name",name,window,cx);
                card=card.child(div().flex().gap_2().items_center().child("模板名称").child(div().w(px(350.)).child(Input::new(&name_input))));
                for (field,label) in [("sheetNamePattern","工作表名称"),("fileNamePattern","文件名称")]{
                    let input=self.template_input(&format!("mapping.{field}"),text(&self.template["mapping"][field]),window,cx);
                    card=card.child(div().flex().gap_2().items_center().child(label).child(div().w(px(350.)).child(Input::new(&input))));
                }
                card=card.child(div().flex().gap_2().children(arr(&self.template_preview["sheetNames"]).into_iter().enumerate().map(|(index,name)|{
                    let sheet=text(&name);
                    Button::new(SharedString::from(format!("sheet-{index}"))).label(sheet.clone()).on_click(cx.listener(move|this,_,_,cx|{
                        this.template["mapping"]["sheetName"]=json!(sheet);
                        this.send("exportTemplate.preview",json!({"templateId":this.template["id"],"sheetName":sheet,"renderData":false}),ReplyKind::TemplatePreview,true);cx.notify();
                    }))
                })));
                let modes=[("grid","课表左上角"),("school_name","学校"),("term_title","学期"),("schedule_title","课表抬头"),("teacher_name","教师"),("class_name","班级"),("entity_name","对象名称"),("day","星期标题"),("period","节次标题")];
                card=card.child(div().flex().gap_2().flex_wrap().children(modes.map(|(field,label)|{
                    let owned=field.to_string();
                    Button::new(SharedString::from(format!("mapping-{field}"))).label(label).when(self.mapping_field==field,|b|b.primary())
                        .on_click(cx.listener(move|this,_,_,cx|{this.mapping_field=owned.clone();cx.notify();}))
                })));
                let mut grid=div().flex().flex_col().w_full();
                for (row_index,row) in arr(&self.template_preview["cells"]).into_iter().take(12).enumerate(){
                    grid=grid.child(div().flex().children(arr(&row).into_iter().take(10).enumerate().map(|(column,cell)|{
                        self.button(format!("cell-map-{row_index}-{column}"),format!("{} {}",text(&cell["address"]),text(&cell["value"])),Intent::TemplateCell(row_index,column),false,cx).w(px(83.))
                    })));
                }
                card=card.child(div().id("template-cells").max_h(px(300.)).overflow_y_scroll().child(grid))
                    .child(div().text_sm().child(format!("数据锚点 {} · 星期 {} · 节次 {}",text(&self.template["mapping"]["grid"]["anchor"]),text(&self.template["mapping"]["grid"]["dayLabelAnchor"]),text(&self.template["mapping"]["grid"]["periodLabelAnchor"]))));
                card=card.child(div().flex().gap_2()
                    .child(Button::new("orientation").label(format!("方向：{}",text(&self.template["mapping"]["grid"]["orientation"]))).on_click(cx.listener(|this,_,_,cx|{
                        this.template["mapping"]["grid"]["orientation"]=json!(if this.template["mapping"]["grid"]["orientation"]=="days-columns"{"days-rows"}else{"days-columns"});cx.notify();
                    })))
                    .child(Button::new("format").label(format!("内容：{}",text(&self.template["mapping"]["grid"]["cellFormat"]))).on_click(cx.listener(|this,_,_,cx|{
                        this.template["mapping"]["grid"]["cellFormat"]=json!(match text(&this.template["mapping"]["grid"]["cellFormat"]).as_str(){"subject"=>"subject-teacher","subject-teacher"=>"subject-class-room",_=>"subject"});cx.notify();
                    }))));
                card=card.child(Button::new("template-active").label(if self.template["active"]==true{"✓ 模板启用"}else{"○ 模板停用"}).on_click(cx.listener(|this,_,_,cx|{
                    this.template["active"]=json!(this.template["active"]!=true);cx.notify();
                })));
                card=card.child(div().flex().gap_2()
                    .child(self.button("save-template","校验并保存模板",Intent::SaveTemplate,true,cx))
                    .child(Button::new("real-preview").label("真实课表预览").on_click(cx.listener(|this,_,_,cx|{
                        this.send("exportTemplate.save",json!({"template":this.template}),ReplyKind::TemplateValidated,true);
                        this.overlay="template".into();cx.notify();
                    })))
                    .child(Button::new("copy-template").label("复制").on_click(cx.listener(|this,_,_,cx|{
                        this.send("exportTemplate.copy",json!({"templateId":this.template["id"]}),ReplyKind::TemplateImport,true);cx.notify();
                    })))
                    .child(Button::new("delete-template").label("删除").on_click(cx.listener(|this,_,_,cx|{
                        this.send("exportTemplate.delete",json!({"templateId":this.template["id"]}),ReplyKind::Templates,true);cx.notify();
                    }))));
            },
            _=>{
                card=card.child(self.button("backup","备份当前资料",Intent::Backup,true,cx))
                    .child(self.button("restore","恢复备份",Intent::Restore,false,cx))
                    .child(div().text_sm().text_color(rgb(MUTED)).child(format!("资料位置 {}",self.data_path.display())));
            }
        }
        if !self.notice.is_empty(){card=card.child(div().text_sm().text_color(rgb(MUTED)).child(self.notice.clone()));}
        div().absolute().inset_0().bg(black().opacity(0.35)).flex().items_center().justify_center()
            .child(div().id("modal-scroll").max_h(px(740.)).overflow_y_scroll().child(card)).into_any_element()
    }
    fn template_input(&mut self,field:&str,value:String,window:&mut Window,cx:&mut Context<Self>)->Entity<InputState>{
        let key=(format!("template-{field}"),0,0);
        if let Some(input)=self.input_cache.get(&key){return input.clone();}
        let input=cx.new(|cx|InputState::new(window,cx).default_value(value));
        let field=field.to_string();
        self.subscriptions.push(cx.subscribe(&input,move|this,input,event:&InputEvent,cx|{
            if matches!(event,InputEvent::Change){
                let value=json!(input.read(cx).value().to_string());
                if let Some(key)=field.strip_prefix("mapping."){this.template["mapping"][key]=value;}else{this.template[&field]=value;}
                cx.notify();
            }
        }));
        self.input_cache.insert(key,input.clone());input
    }
    fn automation_tick(&mut self,cx:&mut Context<Self>){
        let Some(script)=self.automation.clone() else{return;};
        if self.automation_started.elapsed()>Duration::from_secs(180){
            self.notice="自动化验证超时".into();
            self.write_audit(&script,false);
            cx.quit();return;
        }
        let steps=arr(&script["steps"]);
        let Some(command)=steps.get(self.automation_index) else{
            self.write_audit(&script,true);self.automation=None;
            if script["keepOpen"]!=true{cx.quit();}return;
        };
        let op=text(&command["op"]);
        let ready=match op.as_str(){
            "wait"=> {
                let field=text(&command["field"]);
                match field.as_str(){
                    "loaded"=>self.state.is_object()&&!self.busy,
                    "saved"=>!self.dirty&&!self.busy,
                    "candidate"=>self.candidate["candidate"]==true,
                    "schedule"=>!arr(&self.state["data"]["entries"]).is_empty()&&!self.busy,
                    "synced"=>self.state["binding"]["status"]=="synced"&&!self.sync_running,
                    "idle"=>!self.busy&&!self.sync_running&&!self.solving,
                    _=>false,
                }
            },
            _=>!self.busy,
        };
        if !ready{return;}
        if op=="assert"{
            let expected=command["equals"].clone();
            let actual=match text(&command["field"]).as_str(){
                "uiPage"=>json!(if self.step==0{"data"}else{"schedule"}),
                "solverOpen"=>json!(self.solver_open),
                "hardConflicts"=>self.state["data"]["quality"]["hardConflicts"].clone(),
                "scheduled"=>self.state["data"]["quality"]["scheduled"].clone(),
                "sheetCount"=>self.state["binding"]["sheetCount"].clone(),
                "frozenLessons"=>self.candidate["frozenLessons"].clone(),
                "binding"=>self.state["binding"]["status"].clone(),
                "boundsReady"=>json!(self.editor.as_ref().is_some_and(grade_bounds_ready)),
                "slotCount"=>json!(self.editor.as_ref().map(slots).unwrap_or_default().len()),
                "orphanEvents"=>json!(self.editor.as_ref().filter(|e|grade_bounds_ready(e)).map(|e|e.tables.get("events").into_iter().flatten().filter(|r|!slots(e).contains(&r.first().map(event_position).unwrap_or_default())).count()).unwrap_or(0)),
                "templateCount"=>json!(arr(&self.state["data"]["templates"]).len()),
                "validationErrors"=>json!(self.validation.iter().filter(|row|row["status"]=="error").count()),
                "candidateConflicts"=>self.candidate["quality"]["hardConflicts"].clone(),
                _=>Value::Null,
            };
            if expected!=actual{
                self.notice=format!("验证失败：{} 预期 {} 实际 {}",command["field"],expected,actual);
                self.write_audit(&script,false);self.automation=None;cx.quit();return;
            }
        }else if op=="path"{
            self.path_action(&text(&command["kind"]),PathBuf::from(text(&command["path"])),cx);
        }else if op=="demo"{
            self.send("workbench.loadDemo",json!({}),ReplyKind::State,true);
        }else if op=="solve"{
            self.candidate=Value::Null;self.solver_open=true;
            self.send("workbench.startSolve",json!({"mode":text(&command["mode"]),"rules":self.rules,"subjects":self.core}),ReplyKind::SolveStart,true);
        }else if op=="adopt"{
            self.send("workbench.mutate",json!({"action":"accept"}),ReplyKind::Mutation,true);
        }else if op=="stop"{
            self.send("workbench.cancelSolve",json!({}),ReplyKind::Stop,true);
        }else if op=="undo"||op=="redo"{
            self.send("workbench.mutate",json!({"action":op}),ReplyKind::Mutation,true);
        }else if op=="swap"{
            // Wait for this generation's asynchronous validation before changing
            // days; otherwise slower machines can continuously invalidate replies.
            if self.targets_pending(){return;}
            let entries=self.lessons();
            let source_index=self.source.as_ref().and_then(|selected|entries.iter().position(|entry|entry.id==selected.id)).unwrap_or(0);
            if let Some(source)=entries.get(source_index){
                let mut chosen=None;
                for target in entries.iter().filter(|target|target.id!=source.id){
                    if let Some(reasons)=self.targets.get(&target.id){if reasons.is_empty(){chosen=Some(target);break;}}
                }
                if self.source.is_none(){self.source=Some(source.clone());self.view="all".into();self.day=source.day;self.refresh_targets();return;}
                if let Some(target)=chosen{
                    self.send("workbench.mutate",json!({"action":"swap","sourceId":source.id,"targetId":target.id,"targetDay":target.day,"targetPeriod":target.period}),ReplyKind::Mutation,true);
                }else{
                    let next_day=(self.day+1)%5;
                    if next_day==source.day {
                        if let Some(next)=entries.get(source_index+1){self.source=Some(next.clone());self.day=next.day;}
                        else{self.notice="当前方案没有合法的课程互换目标".into();self.write_audit(&script,false);self.automation=None;cx.quit();return;}
                    }else{self.day=next_day;}
                    self.refresh_targets();return;
                }
            }
        }else if op=="templateSave"{
            self.template["name"]=json!("验收学校模板");
            self.template_choices.insert(self.template_kind.clone(),text(&self.template["id"]));
            self.send("exportTemplate.save",json!({"template":self.template}),ReplyKind::TemplateValidated,true);
        }else if op=="exportOptions"{
            self.exports=arr(&command["types"]).iter().map(text).collect();self.include_index=command["index"]==true;
        }else if op=="display"{
            let mut display=self.state["display"].clone();
            if let Some(fields)=command["fields"].as_object(){for (key,value) in fields{display[key]=value.clone();}}
            self.send("workbench.saveDisplay",json!({"display":display}),ReplyKind::Display,true);
        }else if op=="manual"{
            self.editor=Some(blank_editor());self.dirty=true;self.step=0;
        }else if op=="edit"{
            if let Some(editor)=&mut self.editor{
                let table=text(&command["table"]);let row=command["row"].as_u64().unwrap_or(0) as usize;let col=command["col"].as_u64().unwrap_or(0) as usize;
                if let Some(cells)=editor.tables.entry(table.clone()).or_default().get_mut(row){cells.resize(cells.len().max(col+1),json!(""));cells[col]=command["value"].clone();self.dirty=true;}
                if table=="grades"{normalize_events(editor);}
            }
        }else if op=="save"{
            if let Some(editor)=&self.editor{self.send("workbench.saveData",json!({"editor":editor,"commit":true,"confirmed":true}),ReplyKind::Save,true);}
        }else if op=="checkpoint"{
            self.audit.push(format!("checkpoint:{} step={} lessons={} elapsed={:.2}s notice={}",text(&command["name"]),self.step,self.lessons().len(),self.automation_started.elapsed().as_secs_f64(),self.notice));
        }
        self.automation_index+=1;cx.notify();
    }
    fn write_audit(&self,script:&Value,passed:bool){
        if let Some(path)=script["output"].as_str(){
            let _=std::fs::write(path,serde_json::to_string_pretty(&json!({"passed":passed,"steps":self.automation_index,"notice":self.notice,"events":self.audit,"state":self.state,"candidate":self.candidate,"ui":{"page":if self.step==0{"data"}else{"schedule"},"solverOpen":self.solver_open}})).unwrap());
        }
    }
}
fn column_name(index:usize)->String{
    let mut n=index+1;let mut result=String::new();while n>0{n-=1;result.insert(0,(b'A'+(n%26) as u8) as char);n/=26;}result
}
impl Render for Workbench{
    fn render(&mut self,window:&mut Window,cx:&mut Context<Self>)->impl IntoElement{
        let step=self.step;
        let content=if step==0 {self.preparation(window,cx)}else if self.lessons().is_empty(){self.welcome(cx)}else{self.adjustment(cx)};
        let state=self.state.clone();
        let mut tabs=div().flex().gap_6().h_full().items_center();
        for (index,label) in [(2,"课表"),(0,"基础数据")]{
            tabs=tabs.child(div().id(SharedString::from(format!("nav-{index}"))).h_full().px_1().flex().items_center()
                .border_b_2().border_color(rgb(if step==index{GREEN}else{PAPER}))
                .text_color(rgb(if step==index{GREEN}else{MUTED})).font_weight(if step==index{FontWeight::SEMIBOLD}else{FontWeight::NORMAL})
                .cursor_pointer().child(label).on_click(cx.listener(move|this,_,window,cx|this.act(Intent::Nav(index),window,cx))));
        }
        let header=div().h(px(52.)).flex_shrink_0().flex().items_center().justify_between().px_5().bg(rgb(PAPER)).border_b_1().border_color(rgb(LINE))
            .child(div().flex().gap_3().items_center()
                .child(div().text_xl().font_weight(FontWeight::BOLD).text_color(rgb(GREEN)).child("课序"))
                .child(div().flex().flex_col().text_xs().text_color(rgb(MUTED))
                    .child(if state.is_null(){"本地工作台".into()}else{text(&state["data"]["schoolName"])})
                    .child(text(&state["data"]["termTitle"]))))
            .child(tabs)
            .child(div().flex().gap_2().items_center()
                .child(self.button("open-solver",if self.solving{"正在排课…"}else if self.candidate.is_object(){"查看排课方案"}else{"自动排课"},Intent::OpenSolver,true,cx).disabled(self.busy || self.dirty || arr(&self.state["data"]["classes"]).is_empty()))
                .child(self.button("status",self.sync_status(),Intent::Status,false,cx))
                .child(Button::new("settings").label("设置").on_click(cx.listener(|this,_,_,cx|{this.overlay="settings".into();cx.notify();}))));
        let mut root=div().id("kexu-workbench").track_focus(&self.focus).key_context("Kexu").size_full().flex().flex_col().relative()
            .bg(rgb(CANVAS)).text_color(rgb(TEXT)).font_family(if cfg!(windows){"Microsoft YaHei"}else{"PingFang SC"}).text_size(px(14.))
            .on_action(cx.listener(|this,_:&Undo,window,cx|{if !this.dirty && !this.solving && !this.solver_open && this.overlay.is_empty(){this.act(Intent::History(false),window,cx);}}))
            .on_action(cx.listener(|this,_:&Redo,window,cx|{if !this.dirty && !this.solving && !this.solver_open && this.overlay.is_empty(){this.act(Intent::History(true),window,cx);}}))
            .on_action(cx.listener(|this,_:&Cancel,window,cx|this.act(Intent::Clear,window,cx)))
            .on_action(cx.listener(|this,_:&Confirm,window,cx|this.act(Intent::Commit,window,cx)))
            .on_action(cx.listener(|this,_:&MoveLeft,window,cx|this.keyboard_move(-1,0,window,cx)))
            .on_action(cx.listener(|this,_:&MoveRight,window,cx|this.keyboard_move(1,0,window,cx)))
            .on_action(cx.listener(|this,_:&MoveUp,window,cx|this.keyboard_move(0,-1,window,cx)))
            .on_action(cx.listener(|this,_:&MoveDown,window,cx|this.keyboard_move(0,1,window,cx)))
            .child(header)
            .child(div().id("main-content").flex_1().min_h_0().overflow_y_scroll().p_6().child(content))
            .child(div().h(px(32.)).flex_shrink_0().px_6().bg(rgb(PAPER)).border_t_1().border_color(rgb(LINE)).text_xs().text_color(rgb(GREEN)).child(self.notice.clone()));
        if self.solver_open {
            root=root.child(div().absolute().top(px(52.)).bottom_0().left_0().right_0().bg(black().opacity(0.18)).flex().justify_end()
                .child(div().w(px(640.)).max_w_full().h_full().bg(rgb(PAPER)).border_l_1().border_color(rgb(LINE)).flex().flex_col()
                    .child(div().px_5().py_3().flex().items_center().justify_between()
                        .child(div().font_weight(FontWeight::SEMIBOLD).child("排课设置与方案"))
                        .child(self.button("close-solver",if self.solving{"收起，后台继续排课"}else{"关闭"},Intent::CloseSolver,false,cx)))
                    .child(div().id("solver-panel").flex_1().min_h_0().overflow_y_scroll().p_5().child(self.solve_page(cx)))));
        }
        if !self.overlay.is_empty(){root=root.child(self.modal(window,cx));}
        root
    }
}

pub fn start(cx:&mut App,project:PathBuf,data:PathBuf,demo:bool,automation:Option<Value>){
    eprintln!("kexu-native: initializing controls");
    gpui_component::init(cx);
    eprintln!("kexu-native: creating window");
    Theme::change(ThemeMode::Light,None,cx);
    cx.bind_keys([
        KeyBinding::new("left",MoveLeft,Some("Kexu")),KeyBinding::new("right",MoveRight,Some("Kexu")),
        KeyBinding::new("up",MoveUp,Some("Kexu")),KeyBinding::new("down",MoveDown,Some("Kexu")),
        KeyBinding::new("cmd-z",Undo,Some("Kexu")),KeyBinding::new("ctrl-z",Undo,Some("Kexu")),
        KeyBinding::new("cmd-shift-z",Redo,Some("Kexu")),KeyBinding::new("ctrl-shift-z",Redo,Some("Kexu")),
        KeyBinding::new("escape",Cancel,Some("Kexu")),KeyBinding::new("cmd-enter",Confirm,Some("Kexu")),
        KeyBinding::new("ctrl-enter",Confirm,Some("Kexu")),
    ]);
    let bounds=Bounds::centered(None,size(px(1340.),px(880.)),cx);
    cx.open_window(WindowOptions{window_bounds:Some(WindowBounds::Windowed(bounds)),window_min_size:Some(size(px(960.),px(640.))),..Default::default()},move|window,cx|{
        let view=cx.new(|cx|Workbench::new(window,cx,project,data,demo,automation));
        let weak=view.downgrade();
        window.on_window_should_close(cx,move|_,cx|{
            weak.update(cx,|this,cx|{
                if this.dirty||this.busy||this.solving||this.sync_running||matches!(text(&this.state["binding"]["status"]).as_str(),"pending"|"locked"|"conflict"|"error"){
                    this.overlay="exit".into();cx.notify();false
                }else{true}
            }).unwrap_or(true)
        });
        cx.new(|cx|Root::new(view,window,cx))
    }).unwrap();
    cx.on_window_closed(|cx|{if cx.windows().is_empty(){cx.quit();}}).detach();
    cx.activate(true);
}
