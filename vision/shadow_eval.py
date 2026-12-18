import json,sys,numpy as np
from PIL import Image, ImageFilter
D='/home/employee/catan-vision/'
SH=D+'dual/shots-20261218-193920/'
KNOWN={'0,-200':'WHITE settlement','-173,200':'ORANGE settlement','260,50':'RED city','-260,-50':'BLUE settlement',
 '260,-50':'red road end','-260,50':'blue road end','-260,250':'orange road end'}
def feats(cam,frame='white',k=1.0):
    cal=json.load(open(D+cam+'/calibration.json'))
    im=Image.open(SH+f'{cam}-{frame}.jpg').convert('L')
    a=np.asarray(im,float)
    bg=np.asarray(im.filter(ImageFilter.GaussianBlur(cal['patch_radius']*3)),float)
    hp=(a-bg)/np.maximum(bg,20)
    gy,gx=np.gradient(np.asarray(im.filter(ImageFilter.GaussianBlur(1.5)),float))
    g=np.hypot(gx,gy)/np.maximum(bg,20)
    r=cal['patch_radius']*1.6*k
    out={}
    yy,xx=np.mgrid[0:a.shape[0],0:a.shape[1]]
    for key,(x,y) in cal['corners'].items():
        x0,x1,y0,y1=int(x-r),int(x+r)+1,int(y-r),int(y+r)+1
        if x0<0 or y0<0 or x1>a.shape[1] or y1>a.shape[0]: continue
        m=((xx[y0:y1,x0:x1]-x)**2+(yy[y0:y1,x0:x1]-y)**2)<=r*r
        h=hp[y0:y1,x0:x1][m]; gg=g[y0:y1,x0:x1][m]
        if bg[int(y),int(x)]<40: continue  # unlit
        out[key]=dict(shadow=float(-np.percentile(h,5)),edge=float(np.percentile(gg,95)),dark=float((h<-0.12).mean()))
    return out
def litfrac(cam):
    cal=json.load(open(D+cam+'/calibration.json'))
    a=np.asarray(Image.open(SH+f'{cam}-white.jpg').convert('L'),float)
    r=int(cal['patch_radius']*4); out={}
    for k,(x,y) in cal['corners'].items():
        x0,y0=int(max(x-r,0)),int(max(y-r,0)); p=a[y0:int(y+r),x0:int(x+r)]
        out[k]=float((p>0.6*np.median(a[a>40])).mean()) if p.size else 0
    return out
TRUE={'0,-200':'WHITE','-173,200':'ORANGE','260,50':'RED city','-260,-50':'BLUE'}
ROAD={'260,-50','-260,50','-260,250'}
for cam in ('ribbon','usb'):
    f=feats(cam); lit=litfrac(cam)
    emp=[k for k in f if k not in TRUE and k not in ROAD and lit[k]>0.9]
    sc={}
    for k in f:
        z=[]
        for n in ('shadow','edge'):
            v=np.array([f[e][n] for e in emp]); med=np.median(v); mad=np.median(abs(v-med))*1.48+1e-3
            z.append((f[k][n]-med)/mad)
        sc[k]=min(z)   # need BOTH shadow and edge evidence
    thr=max(sc[e] for e in emp)
    print('==',cam,'empty-corner max score',round(thr,1),'(',len(emp),'clean empties)')
    for k,l in list(TRUE.items())+[(r,'road-end') for r in sorted(ROAD)]:
        print(f'  {l:9s} {k:9s} score {sc[k]:6.1f}  lit {lit[k]:.2f}  ->', 'DETECTED' if sc[k]>thr*1.5 else 'missed')
    rest=[(k,round(s,1),round(lit[k],2)) for k,s in sorted(sc.items(),key=lambda kv:-kv[1]) if k not in TRUE and k not in ROAD and s>thr*0.99][:6]
    print('  other high corners (key,score,litfrac):',rest)
