"""Exercise edits across import, period boundaries, solving and the bound Excel file."""
from collections import Counter
from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
from openpyxl import load_workbook
from service import KexuService

class LinkageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.service = KexuService(str(self.root/'db.sqlite'),str(self.root/'templates'))
        source=self.root/'任课.xlsx'
        self.service.excel.create_import_template(str(source))
        self.editor=self.service.dispatch('workbench.openImport',{'path':str(source)})['editor']
        for row in self.editor['tables']['courses']: row[6]=''
        self.save(self.editor)
    def tearDown(self):
        self.service.db.close()
        self.temp.cleanup()
    def save(self, editor):
        result=self.service.dispatch('workbench.saveData',{'editor':editor,'commit':True,'confirmed':True})
        self.assertIsNotNone(result['state'],result['validation']['rows'])
        return result['state']
    def solve(self, mode='quick'):
        state=self.service.dispatch('workbench.state',{})
        candidate=self.service.dispatch('workbench.generate',{'mode':mode,'rules':state['data']['rules'],'subjects':state['data']['coreSubjects']})
        self.assertEqual(candidate['quality']['hardConflicts'],0)
        return self.service.dispatch('workbench.mutate',{'action':'accept'})
    def test_hours_and_slot_shrink_keep_schedule_and_workbook_in_sync(self):
        initial=self.solve()
        path=self.root/'绑定课表.xlsx'
        self.service.dispatch('workbench.publish',{'path':str(path)})
        original_bytes=path.read_bytes()
        edit=deepcopy(self.editor)
        edit['tables']['grades']=[[row[0],3,1] for row in edit['tables']['grades']]
        # Existing configured events outside the new boundary cannot be silently committed.
        rejected=self.service.dispatch('workbench.saveData',{'editor':edit,'commit':True,'confirmed':True})
        self.assertIsNone(rejected['state'])
        self.assertTrue(any('不在当前作息内' in r['message'] for r in rejected['validation']['rows']))
        self.assertEqual(self.service.db.entries(),initial['data']['entries'])
        edit['tables']['events']=[r for r in edit['tables']['events'] if r[0] in ['上午第1节前','上午第2节前','上午第3节前','下午第1节前']]
        edit['tables']['courses'][0][6]='周一:5'
        rejected=self.service.dispatch('workbench.saveData',{'editor':edit,'commit':True,'confirmed':True})
        self.assertIsNone(rejected['state'])
        edit['tables']['courses'][0][6]=''
        edit['tables']['courses'][0][3]=int(edit['tables']['courses'][0][3])+1
        state=self.save(edit)
        self.assertEqual(state['binding']['status'],'awaiting-schedule')
        self.assertEqual(path.read_bytes(),original_bytes)
        self.assertFalse(state['data']['entries'])
        self.assertEqual(len(state['data']['periodConfig']['times']),4)
        self.assertEqual(sum(a['weeklyHours'] for a in state['data']['assignments']),11)
        state=self.solve('local')
        entries=state['data']['entries']
        self.assertEqual(len(entries),11)
        self.assertTrue(all(e['period'] in range(1,5) for e in entries))
        actual=Counter((e['classId'],e['subject']) for e in entries)
        self.assertTrue(all(actual[(a['classId'],a['subject'])]==a['weeklyHours'] for a in state['data']['assignments']))
        synced=self.service.dispatch('workbench.publish',{})
        self.assertEqual(synced['status'],'synced')
        self.assertNotEqual(path.read_bytes(),original_bytes)
        book=load_workbook(path)
        text=' '.join(str(v or '') for s in book if s.title.startswith('班级-') for row in s.values for v in row)
        self.assertIn('13:35',text)
        self.assertNotIn('第5节',text)
        book.close()
    def test_global_morning_shift_cannot_freeze_old_afternoon_ids(self):
        self.solve()
        edit=deepcopy(self.editor)
        edit['tables']['grades'].append(['新增年级',5,1])
        edit['tables']['courses'].append(['新增年级','新班','美术',1,'新教师','','',''])
        self.save(edit)
        self.assertEqual(self.service.db.max_morning_periods(),5)
        self.assertEqual(self.service._workbench.frozen_courses(),{})
        state=self.solve('local')
        self.assertEqual(len(state['data']['entries']),11)
        self.assertTrue(all(e['period']!=5 for e in state['data']['entries'] if e['grade']!='新增年级'))

    def test_candidate_acceptance_rechecks_counts_and_slots_atomically(self):
        state=self.solve()
        entries=state['data']['entries']
        for invalid, message in [(deepcopy(entries[:-1]),'课程数量'), (deepcopy(entries),'无效星期')]:
            if message=='无效星期':invalid[0]['day']=5
            self.service.db.save_schedule_candidate({'entries':invalid,'candidate':True})
            with self.assertRaisesRegex(ValueError,message):
                self.service.dispatch('workbench.mutate',{'action':'accept'})
            self.assertEqual(self.service.db.entries(),entries)

    def test_empty_generated_event_rows_do_not_force_a_replan(self):
        initial=self.solve()
        edit=deepcopy(self.editor)
        edit['tables']['events'].append(['上午第1节前','',''])
        edit['tables']['term'][1][1]='新的课表抬头'
        state=self.save(edit)
        self.assertEqual(state['data']['entries'],initial['data']['entries'])
        self.assertEqual(state['data']['scheduleTitle'],'新的课表抬头')
