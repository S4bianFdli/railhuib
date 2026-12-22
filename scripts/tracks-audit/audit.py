import json,collections,math,sys
F='/mnt/user-data/attachments/da81ab69-f673-5a4e-b8cc-4a091cc489be/708e53d4-railway_tracks_java_sumatra.geojson'
d=json.load(open(F)); fs=d['features']
print('top keys',[k for k in d if k!='features'],'crs' in d, 'n',len(fs))
C=collections.Counter
gt=C(f['geometry']['type'] if f.get('geometry') else None for f in fs); print('geom',gt)
keys=C(); 
for f in fs: keys.update(f['properties'].keys())
print('props',keys)
for k in ['railway','railway_group','usage','service','gauge','electrified','operator','maxspeed','bridge','tunnel','railhub_region','source']:
    c=C(str(f['properties'].get(k)) for f in fs); print(k,len(c),c.most_common(12))
ids=C(f['properties'].get('osm_id') for f in fs); dup={k:v for k,v in ids.items() if v>1}
print('osm_id null',ids.get(None,0),'dup ids',len(dup),'dup rows',sum(dup.values()))
print('types osm_id',C(type(f['properties'].get('osm_id')).__name__ for f in fs))
# geometry validation
bad=C(); R=6371008.8
def dist(a,b):
    r=math.pi/180; dl=(b[1]-a[1])*r; dg=(b[0]-a[0])*r
    h=math.sin(dl/2)**2+math.cos(a[1]*r)*math.cos(b[1]*r)*math.sin(dg/2)**2
    return 2*R*math.asin(math.sqrt(min(1,h)))
minx=miny=1e9;maxx=maxy=-1e9; tot=0; npts=0; lenmis=0; samples=[]
reg=C(); regbad=0
for f in fs:
    g=f['geometry']; p=f['properties']
    if not g: bad['no_geom']+=1; continue
    if g['type']=='MultiLineString': lines=g['coordinates']
    elif g['type']=='LineString': lines=[g['coordinates']]
    else: bad['other_type']+=1; continue
    L=0
    for ln in lines:
        if len(ln)<2: bad['lt2_pts']+=1
        for i,pt in enumerate(ln):
            if len(pt)<2 or not all(isinstance(x,(int,float)) for x in pt[:2]): bad['nonnumeric']+=1; continue
            x,y=pt[0],pt[1]; npts+=1
            if not(-180<=x<=180 and -90<=y<=90): bad['out_of_range']+=1
            if not(94<=x<=116 and -12<=y<=7): bad['outside_indonesia_bbox']+=1
            minx=min(minx,x);maxx=max(maxx,x);miny=min(miny,y);maxy=max(maxy,y)
            if i: 
                dd=dist(ln[i-1],pt); L+=dd
                if dd==0: bad['zero_len_seg']+=1
                if dd>5000: bad['seg_gt_5km']+=1
        if ln and ln[0]==ln[-1] and len(ln)>3: bad['closed_ring']+=1
        if len(ln)>=2:
            dupc=sum(1 for i in range(1,len(ln)) if ln[i]==ln[i-1]); bad['dup_consec_pts']+=dupc
    tot+=L
    lk=p.get('length_km')
    if lk is None: bad['no_length_km']+=1
    elif L>0 and abs(lk*1000-L)>max(5,0.05*L): lenmis+=1
    # region check by lng
    x=lines[0][0][0]
    r=p.get('railhub_region'); reg[r]+=1
    if (r=='Jawa' and x>115) or (r=='Sumatra' and x>108): regbad+=1
print('bbox',minx,miny,maxx,maxy,'points',npts,'total km',tot/1000)
print('bad',dict(bad),'length mismatch>5%',lenmis,'region mismatch',regbad, reg)
# railway_group x railway
print(C((f['properties']['railway_group'],f['properties']['railway']) for f in fs).most_common(30))
print(C((f['properties']['railway_group'],f['properties'].get('usage')) for f in fs).most_common(30))
print('name null',sum(1 for f in fs if not f['properties'].get('name')),'operator null',sum(1 for f in fs if not f['properties'].get('operator')))
# km by group
km=C()
for f in fs: km[f['properties']['railway_group']]+=f['properties'].get('length_km') or 0
print('km by group',km)
