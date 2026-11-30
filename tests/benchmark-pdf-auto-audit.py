"""Controlled synthetic PDF-audit benchmark. Requires Node, Pillow and local Tesseract 5.
The numbered prompts, source symbols and bounding boxes below are synthetic.
"""
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT = 800, 1000
FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 25)

def box(left, top, right, bottom):
    return dict(left=left, top=top, right=right, bottom=bottom)

def draw_crop(crop, number):
    image = Image.new('RGB', (WIDTH, HEIGHT), 'white')
    draw = ImageDraw.Draw(image)
    for x, y, text in [
        (95, 33, 'TYPE HEADER'), (90, 170, 'If x is positive'),
        (90, 310, f'{number}. Calculate 8 + 2'), (627, 380, 'FINAL'),
        (90, 509, 'x = y + 2'), (90, 887, 'Answer: 10'),
    ]:
        draw.text((x, y), text, fill='black', font=FONT)
    draw.ellipse((370, 664, 468, 765), outline='black', width=5)
    return image.crop((int(crop['left']*WIDTH), int(crop['top']*HEIGHT),
                      int(crop['right']*WIDTH), int(crop['bottom']*HEIGHT)))

def generate_cases():
    base = box(.07,.13,.94,.80)
    cases = []
    for target in ('normal','missing','duplicate','clipped','formula','figure','condition','title','exposure','answerMatch','math'):
        for repeat in range(3):
            label = str(len(cases)+1).zfill(2)
            reference = dict(key=label, page=1,labelPage=1,rect=base,prompt='Calculate 8 + 2',
                             answer='' if target=='math' else '10',
                             evidence=[
                                 dict(kind='clipped',rect=box(.10,.311,.36,.338)),
                                 dict(kind='clipped',rect=box(.78,.381,.875,.411)),
                                 dict(kind='condition',rect=box(.10,.171,.37,.201)),
                                 dict(kind='formula',rect=box(.10,.510,.30,.538)),
                                 dict(kind='figure',rect=box(.46,.664,.59,.767))],
                             restricted=[dict(kind='title',rect=box(.11,.033,.31,.058)),
                                         dict(kind='exposure',rect=box(.11,.887,.28,.914))])
            crop = dict(id='item-'+label,key=label,page=1,labelPage=1,rect=dict(base),answer='11' if target=='math' else '10',
                        linkedAnswer='7' if target=='answerMatch' else '',repairable=True)
            changes = {'clipped':dict(right=.76),'formula':dict(bottom=.49),'figure':dict(bottom=.65),
                       'condition':dict(top=.28),'title':dict(top=.02),'exposure':dict(bottom=.95)}
            if target in changes:
                crop['rect'].update(changes[target])
            crops = [] if target=='missing' else [crop]
            if target=='duplicate':
                crops.append(dict(crop,id='extra-'+label))
            cases.append(dict(target=target,number=label,references=[reference],crops=crops))
    cases.extend(dict(cases[i],number='control-'+str(i)) for i in range(3))
    return cases

def ocr_flags(case, file):
    if not case['crops']:
        return {'missing'}
    found = {'duplicate'} if len(case['crops']) > 1 else set()
    draw_crop(case['crops'][0]['rect'],case['references'][0]['key']).save(file)
    text = subprocess.check_output(['tesseract',str(file),'stdout','-l','eng','--psm','11'],
                                   stderr=subprocess.DEVNULL,text=True).lower()
    searches = {'clipped':r'\bfinal\b','formula':r'\bx\s*=\s*y\s*\+\s*2\b','condition':r'\bif\s+x\s+is\s+positive\b'}
    found.update(kind for kind, pattern in searches.items() if not re.search(pattern,text))
    if 'type header' in text:
        found.add('title')
    if 'answer:' in text:
        found.add('exposure')
    return found

def scores(cases, findings):
    targets = [case['target'] for case in cases]
    detected = sum(target!='normal' and target in flags for target,flags in zip(targets,findings))
    false_alarms = sum(target=='normal' and bool(flags) for target,flags in zip(targets,findings))
    passing = sum(target=='normal' for target in targets)
    return dict(targetDetected=detected,defective=len(targets)-passing,normal=passing,falseAlarms=false_alarms,
                classified=(detected+passing-false_alarms),total=len(targets),flagged=sum(bool(flags) for flags in findings),
                byTarget={kind:[sum(t==kind and kind in flags for t,flags in zip(targets,findings)),targets.count(kind)]
                          for kind in sorted(set(targets)) if kind!='normal'})

def main():
    cases=generate_cases()
    node = """const {auditPdfEvidence}=require('./problem-auto-audit');let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const inputs=JSON.parse(s),begin=performance.now();const reports=inputs.map(auditPdfEvidence);console.log(JSON.stringify({elapsedMs:performance.now()-begin,reports}));});"""
    process=subprocess.run(['node','-e',node],input=json.dumps(cases),cwd=ROOT,text=True,check=True,capture_output=True)
    rules=json.loads(process.stdout)
    rule_flags=[{issue for row in result['findings'] for issue in row['issues']} for result in rules['reports']]
    with tempfile.TemporaryDirectory() as scratch:
        started=time.perf_counter()
        ocr=[ocr_flags(case,Path(scratch)/'crop.png') for case in cases]
        ocr_ms=(time.perf_counter()-started)*1000
    own=scores(cases,rule_flags)
    own.update(totalMs=round(rules['elapsedMs'],2),
               safeProposals=sum(1 for result in rules['reports'] for repair in result['repairs'] if not repair['remaining']),
               unresolved=sum(result['counts']['unresolved'] for result in rules['reports']))
    print(json.dumps(dict(data='synthetic',rules=own,ocr={**scores(cases,ocr),'totalMs':round(ocr_ms,2)},paidCalls=0),indent=2))

if __name__=='__main__':
    main()
