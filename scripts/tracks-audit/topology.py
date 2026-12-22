import json,collections,math
F='/mnt/user-data/attachments/da81ab69-f673-5a4e-b8cc-4a091cc489be/708e53d4-railway_tracks_java_sumatra.geojson'
fs=json.load(open(F))['features']
C=collections.Counter
key=lambda p:(round(p[0],6),round(p[1],6))
# boundary zone
z=[f for f in fs if f['properties']['railhub_region'].startswith('Jawa-S')]
xs=[c[0] for f in z for c in f['geometry']['coordinates']]; ys=[c[1] for f in z for c in f['geometry']['coordinates']]
print('boundary zone x',min(xs),max(xs),'y',min(ys),max(ys), C(f['properties']['railway_group'] for f in z))
# long segs
R=6371008.8
def dist(a,b):
    r=math.pi/180; dl=(b[1]-a[1])*r; dg=(b[0]-a[0])*r
    h=math.sin(dl/2)**2+math.cos(a[1]*r)*math.cos(b[1]*r)*math.sin(dg/2)**2
    return 2*R*math.asin(math.sqrt(min(1,h)))
for f in fs:
    c=f['geometry']['coordinates']
    for i in range(1,len(c)):
        d=dist(c[i-1],c[i])
        if d>5000: print('long seg',f['properties']['osm_id'],f['properties']['railway'],f['properties']['name'],round(d))
# duplicate geometries
g=C(json.dumps(f['geometry']['coordinates']) for f in fs); print('identical geometry groups',sum(1 for v in g.values() if v>1))
rg=C(json.dumps(f['geometry']['coordinates'][::-1]) for f in fs)
print('reverse-identical', sum(1 for f in fs if json.dumps(f['geometry']['coordinates']) in rg and json.dumps(f['geometry']['coordinates'])!=json.dumps(f['geometry']['coordinates'][::-1]) and rg[json.dumps(f['geometry']['coordinates'])]>0 and json.dumps(f['geometry']['coordinates']) in g and False))
# topology on operating rail
def topo(sel,name):
    ep=C(); 
    es=[f for f in fs if sel(f)]
    nodes={}  # vertex usage
    for f in es:
        c=f['geometry']['coordinates']
        ep[key(c[0])]+=1; ep[key(c[-1])]+=1
    # union-find over shared endpoints and shared interior vertices
    par={}
    def find(x):
        while par.setdefault(x,x)!=x: par[x]=par[par[x]]; x=par[x]
        return x
    vert={}
    for i,f in enumerate(es):
        for p in f['geometry']['coordinates']:
            k=key(p)
            if k in vert: par.setdefault(i,i); par[find(i)]=find(vert[k])
            else: vert[k]=i
        par.setdefault(i,i)
    comps=C(find(i) for i in range(len(es)))
    sizes=sorted(comps.values(),reverse=True)
    km=C()
    for i,f in enumerate(es): km[find(i)]+=f['properties']['length_km']
    print(name,'segments',len(es),'components',len(comps),'top sizes',sizes[:8],'top km',[round(v) for v in sorted(km.values(),reverse=True)[:8]],'singletons',sum(1 for s in sizes if s==1))
    # endpoints that are dangling (deg1) 
    deg1=[k for k,v in ep.items() if v==1]; print('  dangling endpoints',len(deg1),'of',len(ep))
    # near-miss: dangling endpoints within 15m of a different component's vertex
    import itertools
    grid=collections.defaultdict(list)
    for k,i in vert.items(): grid[(int(k[0]*1000),int(k[1]*1000))].append((k,i))
    near=0; samples=[]
    for k in deg1:
        gx,gy=int(k[0]*1000),int(k[1]*1000); best=None
        for dx in(-1,0,1):
            for dy in(-1,0,1):
                for k2,i in grid.get((gx+dx,gy+dy),[]):
                    if k2==k: continue
                    d=dist(k,k2)
                    if d<15 and (best is None or d<best[0]):
                        # different component?
                        if find(i)!=find(vert[k]): best=(d,k2)
        if best: near+=1; samples.append((k,best))
    print('  dangling endpoints with a vertex of ANOTHER component within 15 m (near-miss gaps):',near, samples[:3])
    return es
topo(lambda f:f['properties']['railway']=='rail' and f['properties']['railway_group']=='operating','operating rail')
topo(lambda f:f['properties']['railway']=='rail' and f['properties']['railway_group']=='operating' and f['properties']['service'] is None and f['properties']['usage'] in('main','branch',None),'operating rail non-service')
topo(lambda f:f['properties']['railway']=='rail' and f['properties']['railway_group']=='operating' and f['properties']['railhub_region']=='Jawa','Jawa operating rail')
topo(lambda f:f['properties']['railway']=='rail' and f['properties']['railway_group']=='operating' and f['properties']['railhub_region']=='Sumatra','Sumatra operating rail')
# vertex sharing mid-way (junctions not at endpoints)
