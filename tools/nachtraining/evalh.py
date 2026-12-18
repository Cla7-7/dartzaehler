"""Hold-out-Messung im Laufzeit-Maßstab: Exporte 17.12. 22:04 (V42), 18.12. 16:04 (V46) + fester Testsatz."""
import os,json,sys,random,numpy as np,onnxruntime as ort
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import build
meta=[m for m in json.load(open('/tmp/ds/meta.json')) if m['hold']]
for path in sys.argv[1:]:
    sess=ort.InferenceSession(path); random.seed(7)
    res={k[-5:]:[0,0,0] for k in build.HOLD}|{'test':[0,0,0]}
    for m in meta:
        W=m['W']; a=random.uniform(0,6.28); r=0.06*W
        cx,cy=m['tv'][0]+r*np.cos(a),m['tv'][1]+r*np.sin(a)
        c,to=build.canvas(m,W,cx,cy); k=640/W
        o=sess.run(None,{'images':np.asarray(c,np.float32).transpose(2,0,1)[None]/255})[0][0]; o=o[:,o[4]>=0.25]
        tx,ty=to(m['tv']); oth=[to(p) for p in m['others']]
        key=m['exp'][-5:] if m['exp'] in build.HOLD else 'test'; R=res[key]; R[2]+=1
        if o.shape[1]:
            d=np.hypot(o[0]-tx,o[1]-ty)/k
            R[0]+=d.min()<=15
            ok=[i for i in range(o.shape[1]) if d[i]<=150 and all(np.hypot(o[0,i]-px,o[1,i]-py)/k>15 for px,py in oth)]
            if ok: R[1]+=d[max(ok,key=lambda i:o[4,i])]<=15
    print(path.split('/')[-1], {k:f'nah {a}/{n}, beste {b}/{n}' for k,(a,b,n) in res.items()})
