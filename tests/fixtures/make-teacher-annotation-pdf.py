"""Generate a private-layout test fixture with synthetic text and vector graphics only."""
import sys
import fitz

OUT=sys.argv[1]
doc=fitz.open()
blue=(.11,.30,.85)
red=(.78,.14,.20)
dark=(0,0,0)
answers=doc.add_ocg('Teacher answers')
mixed=doc.add_ocg('Solutions')
for index,(color,layer) in enumerate([(blue,0),(red,0),(dark,0),(blue,answers),(blue,mixed),(blue,0),(blue,0),(blue,0),(red,0)]):
    p=doc.new_page(width=595,height=842)
    p.insert_text((55,160),'Given the condition x > 2.',fontsize=13,color=color,oc=mixed if index==4 else 0)
    p.insert_text((60,223),'x = y + 2',fontsize=13,color=color)
    p.draw_polyline([(360,260),(410,170),(450,260),(360,260)],width=2,color=color)
    if index!=6:
        p.insert_text((55,430),'1. Calculate 5 + 2.',fontsize=13,color=color)
    label={7:'Answer:',8:'Answer: x <'}.get(index,'Answer: 7')
    p.insert_text((55,572),label,fontsize=13,color=color,oc=layer)
    if index==7:
        p.insert_text((55,595),'7',fontsize=13,color=color)
    if index==5:
        p.draw_line((36,566),(152,566),width=2,color=color)
    if index==8:
        x=55+fitz.get_text_length(label,fontsize=13)+4
        p.insert_text((x,567),'5',fontsize=9,color=color)
        p.draw_line((x,570),(x+5,570),width=.5,color=color)
        p.insert_text((x,578),'2',fontsize=9,color=color)
doc.save(OUT)
