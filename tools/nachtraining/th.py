import os,json,sys,numpy as np,onnxruntime as ort
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import build
meta=[m for m in json.load(open('/tmp/ds/meta.json')) if m['hold']]
for p in sys.argv[1:]:
    s=ort.InferenceSession(p); R=[]
    for m in meta:
        c,to=build.canvas(m,m['W'],*m['tv']); k=640/m['W']
        o=s.run(None,{'images':np.asarray(c,np.float32).transpose(2,0,1)[None]/255})[0][0]
        tx,ty=to(m['tv']); d=np.hypot(o[0]-tx,o[1]-ty)/k; oth=[to(q) for q in m['others']]
        ok=[i for i in range(o.shape[1]) if d[i]<=150 and all(np.hypot(o[0,i]-a,o[1,i]-b)/k>15 for a,b in oth)]
        if ok: i=max(ok,key=lambda i:o[4,i]); R.append((o[4,i],d[i]<=15))
    R=np.array(R)
    for t in (0.2,0.25,0.3,0.35,0.4,0.5):
        sel=R[R[:,0]>=t]; print(p.split('/')[-1],t,'gewählt',len(sel),'davon richtig',int(sel[:,1].sum()))
