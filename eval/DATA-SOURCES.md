# Evaluation data sources and pre-checks

Written in M7 before any measurement. Only identifiers, per-image numbers and aggregates are committed from UIEB. No image file, crop, thumbnail or screenshot of a UIEB image is in this repository, and `.gitignore` plus `scripts/precommit-scan.mjs` reject image files under `eval/`.

## UIEB (Underwater Image Enhancement Benchmark)

- Source page: https://li-chongyi.github.io/proj_benchmark.html (official page, single download port).
- Paper: C. Li, C. Guo, W. Ren, R. Cong, J. Hou, S. Kwong, D. Tao, "An Underwater Image Enhancement Benchmark Dataset and Beyond", IEEE Trans. Image Process. 29, 4376-4389 (Crossref print date 2020; arXiv 1901.05495). DOI 10.1109/TIP.2019.2955241, checked in Crossref (title, volume 29, pages 4376-4389 match).
- Terms read on the page: non-commercial use only, academic purposes only, re-distribution forbidden. Consequences: the images stay on the owner's disk at `C:\Users\anikaus\Desktop\Vendor Specialist\Kiro Projects\.datasets\uieb\` (outside the repository), are never copied into the repository, committed, shown in screenshots, uploaded or published. Whether a public portfolio README of aggregate results meets "academic purposes" is the owner's call before publishing (OD-05).
- Provenance of the references (checked against the paper text, section III-B, through the ar5iv rendering of arXiv 1901.05495v2): each raw image was enhanced by 12 methods (9 underwater enhancement methods, 2 dehazing methods and the commercial app dive+). 50 volunteers made pairwise comparisons and the winner by majority vote became the reference. The paper's Table I and text state that most references come from dive+ and the fusion-based method. The references are therefore "best existing output among 12 methods", not ground truth. Raw images where more than half of the votes were "dissatisfied" became the 60 challenging images.

### Archives (SHA-256 recorded by the owner-side extraction, `.agents/tasks/underwater-enhancer/uieb-precheck.md`)

| Archive | Size | SHA-256 |
|---|---|---|
| raw-890.rar | 634.5 MB | 3DBFFA5661B1073FD99C5B49D497F7C8DE73743E4B24E159E6C0EB027A6EDB94 |
| reference-890.rar | 786.3 MB | 6FAC6BF448823AA7911EA215DF0AF7F8EABB62DE957733DAEFA4F4F7C19849C2 |
| challenging-60.rar | 29.8 MB | 4D112EBD73044845B365007E34876A00271C81A84A516D29231E1069B056223D |

Extraction notes from that file: 7-Zip with the passwords printed on the official page; the first extraction of the reference set stopped at 736 files and a full re-extraction gave 890; the integrity test of `challenging-60.rar` passed. Hashes were taken from the archive files as downloaded; this build did not recompute them.

### Counts, formats and dimensions (measured in M7 by `node eval/precheck.mjs`, which reads file headers only)

Counts match the expectation: raw 890, reference 890, challenging 60. File names in raw and reference are identical (0 differences); the 60 challenging names do not overlap the raw names; every raw and reference pair has identical width and height (0 mismatches).

| Set | Files | Real format (by magic bytes) | Width min / median / max | Height min / median / max | Pixels min / median / max |
|---|---|---|---|---|---|
| raw | 890 | 890 PNG (8-bit RGB) | 225 / 664 / 2180 | 159 / 480 / 1450 | 50,232 / 316,386.5 / 3,154,460 |
| reference | 890 | 889 PNG (8-bit RGB), 1 JPEG | 225 / 664 / 2180 | 159 / 480 / 1450 | 50,232 / 316,386.5 / 3,154,460 |
| challenging | 60 | 57 PNG (8-bit RGB), 3 JPEG | 259 / 1280 / 2000 | 194 / 720 / 1124 | 50,246 / 921,600 / 2,248,000 |

Finding: all 1,840 files carry the extension `.png`, but one reference file (`7027`) and three challenging files (`100001`, `2`, `5`) contain JPEG data. The harness therefore decides the decoder by magic bytes, never by extension (`eval/lib/decode.mjs`). The challenging set sits in a nested folder `challenging/challenging-60/`. The largest UIEB image is 3.15 MP, so UIEB cannot test the 12 MP and 24 MP claims; those are tested on synthetic images (eval-plan 2.1).

Per-image identifiers and sizes are in `eval/data/dimensions.json` (numbers only); the aggregates above are in `eval/data/precheck.json`.

## Quality-metric papers (DOIs opened before any README sentence cites them)

Both DOIs were opened on 2026-12-08. `https://doi.org/<doi>` redirected to the IEEE Xplore record (documents 7300447 and 7305804, a redirect the fetch tool of this build would not follow because it used `http:`; the Xplore page itself was therefore not read). The bibliographic fields below come from Crossref (`https://api.crossref.org/works/<doi>`), whose "resource.primary.URL" points at those same Xplore documents.

| Metric | DOI | Title | Journal | Volume | Issue | Pages | Year |
|---|---|---|---|---|---|---|---|
| UCIQE | 10.1109/TIP.2015.2491020 | An Underwater Color Image Quality Evaluation Metric | IEEE Transactions on Image Processing | 24 | 12 | 6062-6071 | 2015 (Dec) |
| UIQM | 10.1109/JOE.2015.2469915 | Human-Visual-System-Inspired Underwater Image Quality Measures | IEEE Journal of Oceanic Engineering | 41 | 3 | 541-551 | 2016 (Jul) |

Authors (Crossref): UCIQE, Miao Yang and Arcot Sowmya; UIQM, Karen Panetta, Chen Gao and Sos Agaian. The first author of the UCIQE paper is listed by Crossref as "Miao Yang"; eval-plan.md wrote "M. Yang", which is consistent. These match the citation text in eval-plan.md 6.1.

## Metric reference implementation

Pinned: GitHub `xueleichen/PSNR-SSIM-UCIQE-UIQM-Python`, commit `a5913356e54db4ace17cbc1398348d14726e21b0`, file `nevaluate.py` (MIT licence). It was read in full from `raw.githubusercontent.com` at that commit in M7. Python is not installed on the build machine, so the reference could not be run and the port is **own implementation, not cross-validated** (eval-plan 6.1 fallback). `eval/metrics/UCIQE-UIQM-NOTES.md` lists where the plan text and the pinned code differ and which choice the port makes.

## Other data

- No model downloads in M7 (Lite only).
- Sharma, Wu and Dalal (2005) CIEDE2000 test pairs: `test/data/sharma-ciede2000.txt` (from M2).
- Fallback datasets (EUVP, own paired set) were not needed.
