"""Reproducibly bundle the offline audit tool. No package downloads."""
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parent
def bundle():
    def read(rel):
        return (ROOT / rel).read_text(encoding="utf-8")
    page = read('ui/index.html')
    examples = {k: read(f'demo/{k}.csv') for k in ('promises','billing','alternative')}
    for slot, data in [('STYLE',read('ui/style.css')), ('ENGINE',read('engine.js')),
                       ('EXAMPLES',json.dumps(examples,ensure_ascii=True).replace('<',r'\u003c')), ('UI',read('ui/app.js'))]:
        assert page.count('/*'+slot+'*/')==1 and '</script' not in data.lower()
        page=page.replace('/*'+slot+'*/',data)
    return page
if __name__=='__main__':
    (ROOT/'Adam-Labs-Audit.html').write_bytes(bundle().encode())
