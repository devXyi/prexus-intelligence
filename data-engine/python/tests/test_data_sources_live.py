"""Initial provider contract check for a public point, with no credentials."""
import os
import time
import warnings
from datetime import datetime, timezone, timedelta
from concurrent.futures import ThreadPoolExecutor
import httpx
import pytest
from adapters.open_meteo_data import PublicFile, OmFileReader, DOMAIN, ORIGIN


def check(d):
    with httpx.Client(timeout=5, trust_env=False, follow_redirects=False) as c:
        try:
            if d == "power":
                res = c.get("https://power.larc.nasa.gov/api/temporal/daily/point", params={
                    "latitude": 19.076, "longitude": 72.878, "parameters": "T2M_MAX,T2M_MIN,PRECTOTCORR,WS10M,RH2M",
                    "community":"AG", "format":"JSON", "start":"20250101", "end":"20250108", "time-standard":"UTC"})
                return str(res.status_code) + " " + str({k:v.get('units') for k,v in res.json()['parameters'].items()}) + " " + str(res.json()['header'])[:290]
            meta = c.get(f"{ORIGIN}/data/{d}/static/meta.json")
            if meta.status_code != 200:
                return "status " + str(meta.status_code)
            data = meta.json()
            run = datetime.fromtimestamp(data['last_run_initialisation_time'], timezone.utc)
            msg = str(run)[:13] + " " + str(data.get("temporal_resolution_seconds"))
            if d.startswith('copernicus_era'):
                path=f"/data/{d}/temperature_2m/year_2024.om"
                key="temperature_2m"
            else:
                for hours in (0,6,12):
                    run2 = run - timedelta(hours=hours)
                    path=f"/data_run/{d}/{run2:%Y/%m/%d/%H00Z}"
                    md = c.get(ORIGIN+path+"/meta.json")
                    if md.status_code == 200:
                        break
                if md.status_code != 200:
                    return msg + " missing run " + str(md.status_code)
                v=md.json()['variables']
                msg+=" "+",".join(k for k in ["temperature_2m","precipitation","wind_speed_10m","pm2_5","wave_height"] if k in v)
                key=next(k for k in ["temperature_2m","pm2_5","wave_height"] if k in v)
                path+=f"/{key}.om"
            # Select a fixed dataset object, never a customer file.
            f = PublicFile.__new__(PublicFile)
            f.client,f.path,f.cache,f.available,f.deadline=c,path,{},1<<20,time.monotonic()+12
            stat=c.head(ORIGIN+path)
            stat.raise_for_status()
            f.length=int(stat.headers["Content-Length"])
            f.etag=stat.headers["ETag"]
            with OmFileReader.from_fsspec(f, f.path) as root:
                msg+=" "+str(root.shape)
                if root.get_child_by_name("time") is not None:
                    with root.get_child_by_name("time") as t:
                        msg+=" "+str(t[:3].tolist())
                y,x=round(109.076*(root.shape[0]-1)/180),round(252.878*root.shape[1]/360)
                return msg+" "+str(root[y:y+1,x:x+1,:3].reshape(-1).tolist())+" bytes "+str((1<<20)-f.available)
        except Exception as e:
            return locals().get("msg","") + " "+type(e).__name__+" "+str(e)[:96]


@pytest.mark.skipif(os.getenv("GITHUB_ACTIONS") != "true",reason="initial integration")
def test_sources():
    models="power ecmwf_ifs025 ncep_gfs025 ncep_gfs013 ecmwf_aifs025_single meteofrance_arpege_world025 jma_gsm dwd_icon cmc_gem_gdps cma_grapes_global ukmo_global_deterministic_10km kma_gdps copernicus_era5 copernicus_era5_land cams_global ecmwf_wam025".split()
    with ThreadPoolExecutor(4) as pool:
        results=list(pool.map(check,models))
    for name,result in zip(models,results):
        warnings.warn("Source check "+name+" "+result)
