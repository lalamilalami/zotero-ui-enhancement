import json, re, subprocess, zipfile, xml.etree.ElementTree as ET
from pathlib import Path
root=Path(__file__).resolve().parent
src=root/'src'
manifest=json.loads((src/'manifest.json').read_text())
app=manifest['applications']['zotero']
assert all(app.get(k) for k in ('id','strict_min_version','strict_max_version','update_url'))
assert app['update_url']=='https://ui-enhancement.invalid/updates.json'
for js in src.rglob('*.js'):
    subprocess.run(['node','--check',js],check=True)
pane=(src/'content/preferences.xhtml').read_text()
ET.fromstring('<root xmlns:html="http://www.w3.org/1999/xhtml">'+pane+'</root>')
for lang in ['en-US','zh-CN']:
    ftl=(src/'locale'/lang/'dualtitle-preferences.ftl').read_text()
    missing=set(re.findall('data-l10n-id="([^"]+)"',pane))-set(re.findall(r'^([\w-]+)\s*=',ftl,re.M))
    assert not missing,missing
files={p.relative_to(src).as_posix():p.read_bytes() for p in sorted(src.rglob('*')) if p.is_file() and not p.name.startswith('.')}
out=root/('UI-enhancement-'+manifest['version']+'.xpi')
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    for key,data in files.items(): z.writestr(key,data)
with zipfile.ZipFile(out) as z:
    assert z.testzip() is None and all(z.read(k)==v for k,v in files.items())
    assert 'manifest.json' in files and 'bootstrap.js' in files and 'update.json' not in files
    print(out,len(files),'files OK')
