import json,collections,math
C=collections.Counter
fs=json.load(open('/mnt/user-data/attachments/da81ab69-f673-5a4e-b8cc-4a091cc489be/708e53d4-railway_tracks_java_sumatra.geojson'))['features']
st=json.load(open('/mnt/user-data/attachments/da81ab69-f673-5a4e-b8cc-4a091cc489be/9b030c3e-railhub_master_stasiun_indonesia_plus_penelusuran_batch1-25_audit_nonaktif11_1_.json'))['data']
TR={"cocok_nama_tepat","cocok_multi_sumber","terverifikasi_silang_sumber","terverifikasi_silang_kandidat","terverifikasi_peta_dan_referensi","koordinat_terverifikasi_klaster_kandidat"}
print(C(x.get('status_koordinat') for x in st).most_common())
k0=[k for k in st[0] if 'koord' in k.lower() or k in('lat','lng','latitude','longitude')]; print(k0)
ex=[x for x in st if x.get('status_koordinat') in TR][0]; print({k:ex[k] for k in ex if 'koord' in k or k in('latitude','longitude','lat','lng','lintang','bujur')})

R=6371008.8
def dist(a,b):
    r=math.pi/180; dl=(b[1]-a[1])*r; dg=(b[0]-a[0])*r
    h=math.sin(dl/2)**2+math.cos(a[1]*r)*math.cos(b[1]*r)*math.sin(dg/2)**2
    return 2*R*math.asin(math.sqrt(min(1,h)))
P=lambda f:f['properties']
def routable(f):
    p=P(f); g=p['gauge']
    return p['railway']=='rail' and p['railway_group']=='operating' and (g in (None,'1067')) and p['service'] in (None,'crossover') and p['usage'] in (None,'main','branch')
rt=[f for f in fs if routable(f)]
print('routable segments',len(rt),'km',round(sum(P(f)['length_km'] for f in rt)), C(P(f)['railhub_region'] for f in rt))
# bad-geom excluded
key=lambda p:(round(p[0],6),round(p[1],6))
par={}
def find(x):
    while par.setdefault(x,x)!=x: par[x]=par[par[x]]; x=par[x]
    return x
vert={}
for i,f in enumerate(rt):
    par.setdefault(i,i)
    for p in f['geometry']['coordinates']:
        k=key(p)
        if k in vert: par[find(i)]=find(vert[k])
        else: vert[k]=i
comp=C(find(i) for i in range(len(rt))); 
order={c:n for n,(c,_) in enumerate(comp.most_common())}
kmc=C()
for i,f in enumerate(rt): kmc[order[find(i)]]+=P(f)['length_km']
print('components',len(comp),'segments/km of top 10',[(comp[c],round(kmc[order[c]])) for c,_ in comp.most_common(10)])
# component bbox
for n,(c,_) in enumerate(comp.most_common(8)):
    xs=[];ys=[]
    for i,f in enumerate(rt):
        if find(i)==c:
            for p in f['geometry']['coordinates']: xs.append(p[0]);ys.append(p[1])
    print(' comp',n,'bbox',round(min(xs),2),round(min(ys),2),round(max(xs),2),round(max(ys),2))
# station snap
grid=collections.defaultdict(list)
for i,f in enumerate(rt):
    c=f['geometry']['coordinates']
    for j in range(1,len(c)):
        a,b=c[j-1],c[j]
        for gx in range(int(min(a[0],b[0])*100)-1,int(max(a[0],b[0])*100)+2):
            for gy in range(int(min(a[1],b[1])*100)-1,int(max(a[1],b[1])*100)+2):
                grid[(gx,gy)].append((i,a,b))
def p2s(p,a,b):
    kx=111320*math.cos(math.radians(p[1])); ky=110574
    ax,ay=(a[0]-p[0])*kx,(a[1]-p[1])*ky; bx,by=(b[0]-p[0])*kx,(b[1]-p[1])*ky
    dx,dy=bx-ax,by-ay; L=dx*dx+dy*dy
    t=0 if L==0 else max(0,min(1,-(ax*dx+ay*dy)/L))
    return math.hypot(ax+t*dx,ay+t*dy)
res=C(); bycomp=C(); far=[]; cand=[]
tr=[x for x in st if x.get('status_koordinat') in TR and x.get('latitude') is not None]
print('stations trusted with coords',len(tr),'of',len(st))
for x in tr:
    p=(x['longitude'],x['latitude']); gx,gy=int(p[0]*100),int(p[1]*100)
    best=(1e9,None)
    for dx in range(-3,4):
        for dy in range(-3,4):
            for i,a,b in grid.get((gx+dx,gy+dy),[]):
                d=p2s(p,a,b)
                if d<best[0]: best=(d,i)
    d,i=best
    bucket='<=50m' if d<=50 else '<=150m' if d<=150 else '<=400m' if d<=400 else '<=1000m' if d<=1000 else '>1000m/none'
    res[bucket]+=1
    if i is not None and d<=400: bycomp[order[find(i)]]+=1
    if d>400: far.append((x['id'],x['nama_stasiun'],x.get('status_operasi'),round(d) if i is not None else None))
print('jarak stasiun terpercaya -> segmen routable terdekat',dict(res))
print('stasiun (<=400 m) per komponen',dict(bycomp))
print('status operasi stasiun jauh:',C(f[2] for f in far).most_common(6)); print(far[:12])
