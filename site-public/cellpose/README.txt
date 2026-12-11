Files used by Cell Shape Analyzer to run Cellpose in the browser.

cyto3.onnx
  The Cellpose 3 "cyto3" model (Cellpose 3.1.1.1, MouseLand), converted to ONNX by
  scripts/cellpose/export.py without changing its weights.
  Cellpose code: BSD-3-Clause, Copyright (c) 2020 Howard Hughes Medical Institute (LICENSE-cellpose.txt).
  The Cellpose models are trained on data licensed under CC BY-NC, so the model may be used
  for non-commercial purposes only.
  Stringer C, Wang T, Michaelos M, Pachitariu M (2021) Cellpose: a generalist algorithm for
  cellular segmentation. Nature Methods 18: 100-106.
  Stringer C, Pachitariu M (2025) Cellpose3: one-click image restoration for improved cellular
  segmentation. Nature Methods 22: 592-599.

ort.webgpu.bundle.min.mjs, ort-wasm-simd-threaded.asyncify.mjs, ort-wasm-simd-threaded.asyncify.wasm
  ONNX Runtime Web 1.31.1 (npm package onnxruntime-web, unmodified). MIT License,
  Copyright (c) Microsoft Corporation (LICENSE-onnxruntime.txt).
