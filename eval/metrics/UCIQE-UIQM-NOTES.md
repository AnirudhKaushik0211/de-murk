# UCIQE and UIQM: how the port relates to the pinned code

Pinned reference: `xueleichen/PSNR-SSIM-UCIQE-UIQM-Python`, commit `a5913356e54db4ace17cbc1398348d14726e21b0`, `nevaluate.py`, MIT licence. Python is not installed on the build machine, so the reference was read but not run, and the port is **own implementation, not cross-validated** (eval-plan 6.1). The unit tests use closed-form values worked out by hand (`test/eval-metrics.test.mjs`). Numbers from other implementations of UCIQE and UIQM are not comparable with ours.

Where the plan text and the pinned code disagree, or the code depends on a data type accident, the choice is below. These choices were made before any measurement.

| Item | Pinned code (as read) | This port | Why |
|---|---|---|---|
| `RG = R - G`, `YB = (R + G) / 2 - B` | `rgb` is the `uint8` array from `io.imread`; the subtraction wraps modulo 256 for `R < G` | signed difference | The plan defines RG as `R - G`; wrap-around is a dtype accident, not a definition |
| Grey plane for UIConM | `color.rgb2gray` returns floats in 0..1 | grey in 0..255 with the same weights (0.2125, 0.7154, 0.0721) | The plan (6.1) says "grey image (luma, 0 to 255)". With 0..1 values the PLIP terms with gamma 1026 are nearly linear and UIConM is about 1000 times smaller |
| Sobel | `skimage.filters.sobel` on the uint8 channel (internally scaled to 0..1, normalised kernels, magnitude divided by sqrt 2, reflected borders) | same; `E = round(c * sobel)` with round half to even, capped at 255 | as the plan: "Sobel edge magnitude scaled to 0 to 1" |
| Lab conversion | `skimage.color.rgb2lab` (D65 2 degree, legacy sRGB matrix, threshold 0.008856) | same constants | closest to the code |
| `np.round` | round half to even | round half to even | same |
| Lab for CIEDE2000 | not used by those two metrics | `src/core/colour.mjs` (tested on the 34 Sharma pairs) | primary metric |

Because these choices can move absolute values, UCIQE and UIQM are used only for the descriptive question Q7, never as proof of improvement.
