#!/usr/bin/env python3
"""PDF 수식 글꼴의 위첨자 글리프 매핑을 '글리프 모양'으로 학습한다(유료 AI 없음).
한컴 수식 글꼴(NPIE 등)은 위첨자를 # @ ! 같은 일반 문자 코드에 모양만 바꿔 넣는다. 코드가 아니라 모양(윤곽)이 정답이므로
올라앉은 글리프(아래선이 em의 28% 이상)를 숫자 글리프와 모양 비교해 가장 비슷한 숫자로 매핑한다.
사용: pip install pymupdf fonttools pillow numpy; python3 scripts/learn-font-map.py book.pdf 8 > rules.json  (8 = 대표 쪽 번호, 0부터)"""
import sys,json,io
import fitz,numpy as np
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from PIL import Image,ImageDraw,ImageFont
def learn(buf):
    f=TTFont(io.BytesIO(buf));gs=f.getGlyphSet();cm=f.getBestCmap() or {};upm=f['head'].unitsPerEm
    fnt=ImageFont.truetype(io.BytesIO(buf),200)
    def bounds(c):
        bp=BoundsPen(gs);gs[cm[c]].draw(bp);return bp.bounds
    def norm(c):
        im=Image.new('L',(300,300),0);ImageDraw.Draw(im).text((50,20),chr(c),font=fnt,fill=255)
        a=np.asarray(im);ys,xs=np.where(a>128)
        if not len(ys):return None
        return np.asarray(Image.fromarray(a[ys.min():ys.max()+1,xs.min():xs.max()+1]).resize((20,28)),dtype=float)/255
    info={c:(bounds(c),norm(c)) for c in range(0x21,0x7f) if c in cm and bounds(c)}
    ref={ch:info[ord(ch)][1] for ch in '0123456789' if ord(ch) in info and info[ord(ch)][1] is not None}
    out={}
    for c,(b,n) in info.items():
        if n is None or b[1]<=upm*0.28:continue
        sc=sorted((float(np.abs(n-r).mean()),ch) for ch,r in ref.items())
        if len(sc)<2:continue
        if sc[0][0]<0.05 and sc[1][0]-sc[0][0]>0.1: out[chr(c)]={'sup':sc[0][1],'score':round(sc[0][0],4)}
    return out
if __name__=='__main__':
    doc=fitz.open(sys.argv[1]);rules={}
    for f in doc.get_page_fonts(int(sys.argv[2])):
        name,ext,typ,buf=doc.extract_font(f[0])
        if ext=='ttf' and buf:
            try:m=learn(buf)
            except Exception:continue
            if m:rules[f[3].split('+')[-1]]=m
    print(json.dumps(rules,ensure_ascii=False,indent=1))
