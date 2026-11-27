@echo off
REM Run from the folder containing mandelbrot.cpp, in a shell where emsdk is activated
REM (e.g. after running emsdk_env.bat).

call emcc mandelbrot.cpp -O3 -ffp-contract=off ^
  -s MODULARIZE=1 -s EXPORT_NAME=MandelbrotModule ^
  -s ALLOW_MEMORY_GROWTH=1 -s ENVIRONMENT=worker,web ^
  -s EXPORTED_FUNCTIONS=_refBuf,_buildBLA,_tileBuf,_renderDirect,_renderPerturb,_exposeHeap,_blaNodes ^
  -o mandelbrot.js

if errorlevel 1 (
  echo Build failed.
  exit /b 1
)
echo Built mandelbrot.js and mandelbrot.wasm