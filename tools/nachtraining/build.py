"""Baut YOLO-Datensatz aus den After-Frames (Board-Ausschnitt) im Laufzeit-Maßstab des Netzes."""
import json,glob,os,random,sys,numpy as np,onnxruntime as ort
from PIL import Image
NET=640; BOX=10/NET; HOLD={'dart-training-2026-12-17-22-04','dart-training-2026-12-18-16-04'}  # zurückgehalten (Version 42 bzw. 46)
test=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'docs', 'testsatz.json')))
testids={i for v in test['exporte'].values() for i in v}
sess=None  # altes Netz, für sichere Zusatz-Labels (lazy)
random.seed(1)
def items():
    seen=set()
    for d in sorted(glob.glob('/tmp/ex/*/')):
        exp=os.path.basename(d[:-1])
        S=sorted(json.load(open(d+'labels.json'))['samples'],key=lambda s:s['time'])
        out=[]
        for s in S:
            k=os.path.basename(s['file'])[:-4]
            if k in seen or not s.get('tip') or not s.get('isDart') or s.get('note'): continue
            seen.add(k); r=s.get('replay') or {}
            if not (s.get('after') and r.get('crop') and os.path.exists(d+s['after'])): continue
            b=s['box']; f=b['side']/s['size']
            tv=(b['x']+s['tip']['x']*f, b['y']+s['tip']['y']*f)
            c=s['calib']; D=(np.hypot(c[0]['x']-c[2]['x'],c[0]['y']-c[2]['y'])+np.hypot(c[1]['x']-c[3]['x'],c[1]['y']-c[3]['y']))/2
            vw,vh=s['video']['w'],s['video']['h']
            W=min(max(vw,vh),max(NET,2.2*D))
            out.append(dict(id=k,exp=exp,dir=d,after=d+s['after'],crop=r['crop'],scale=r['scale'],tv=tv,time=s['time'],W=W,vw=vw,vh=vh,label=s.get('label')))
        for i,o in enumerate(out):
            o['others']=[p['tv'] for p in out[max(0,i-2):i] if o['time']-p['time']<15000]
        yield from out
def canvas(o,W,cx,cy):
    """640er Netzbild: Fenster Seite W (Videopixel) um (cx,cy), aus dem After-Frame."""
    k=NET/W; im=Image.open(o['after']).convert('RGB'); s=o['scale']; cr=o['crop']
    im=im.resize((max(1,round(im.width*k/s)),max(1,round(im.height*k/s))))
    ox=(cr['x0']-(cx-W/2))*k; oy=(cr['y0']-(cy-W/2))*k
    c=Image.new('RGB',(NET,NET),(114,114,114)); c.paste(im,(round(ox),round(oy)))
    to=lambda p:((p[0]-(cx-W/2))*k,(p[1]-(cy-W/2))*k)
    return c,to
def run(c):
    global sess
    sess = sess or ort.InferenceSession(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'models', 'tip640.onnx'))
    o=sess.run(None,{'images':np.asarray(c,np.float32).transpose(2,0,1)[None]/255})[0][0]
    return o[:,o[4]>=0.25]
if __name__=='__main__':
    root=sys.argv[1]; V=int(sys.argv[2]) if len(sys.argv)>2 else 3
    meta=[]
    for sp in ('train','val'): os.makedirs(f'{root}/images/{sp}',exist_ok=True); os.makedirs(f'{root}/labels/{sp}',exist_ok=True)
    nt=nv=npseudo=0
    for o in items():
        hold= o['exp'] in HOLD or o['id'] in testids
        meta.append({k:o[k] for k in ('id','exp','after','crop','scale','tv','W','others','label')}|{'hold':hold})
        if hold: nv+=1; sp='val'; reps=[(1.0,0,0)]
        else: nt+=1; sp='train'; reps=[(random.uniform(0.75,1.3),random.uniform(-0.25,0.25),random.uniform(-0.25,0.25)) for _ in range(V)]
        for j,(f,dx,dy) in enumerate(reps):
            W=o['W']*f; cx=o['tv'][0]+dx*W; cy=o['tv'][1]+dy*W
            c,to=canvas(o,W,cx,cy)
            gold=[to(o['tv'])]+[to(p) for p in o['others']]
            pts=list(gold)
            cand=run(c)
            for x,y,w,h,sc in cand.T[np.argsort(-cand[4])]:
                if sc<0.5: break
                if all(np.hypot(x-px,y-py)>(40 if i==0 else 15) for i,(px,py) in enumerate(gold)) and all(np.hypot(x-px,y-py)>10 for px,py in pts):
                    pts.append((x,y)); npseudo+=1
            name=f"{o['id']}_{j}"; c.save(f'{root}/images/{sp}/{name}.jpg',quality=92)
            with open(f'{root}/labels/{sp}/{name}.txt','w') as fh:
                for x,y in pts:
                    if 0<=x<NET and 0<=y<NET: fh.write(f'0 {x/NET:.5f} {y/NET:.5f} {BOX:.5f} {BOX:.5f}\n')
    json.dump(meta,open(f'{root}/meta.json','w'))
    open(f'{root}/data.yaml','w').write(f'path: {root}\ntrain: images/train\nval: images/val\nnames:\n  0: tip\n')
    print('train',nt,'hold',nv,'pseudo',npseudo)
