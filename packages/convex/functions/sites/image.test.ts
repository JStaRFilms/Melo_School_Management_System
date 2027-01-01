import {expect,test} from "vitest";
import { encode } from "fast-png";
import jpeg from "jpeg-js";
import {cleanImage} from "./image";
const pixel = () => encode({width:1,height:1,channels:4,depth:8,data:new Uint8Array([4,90,15,255])});
test("denies malformed, truncated, excessive pixels, unsupported WebP and metadata",() => {
  const png = pixel();
  for (const bad of [png.subarray(0,20),new Uint8Array([...png.subarray(0,-1)]),new Uint8Array([...png.slice(0,16),...new Uint8Array(40),...png.slice(56)])]) expect(() => cleanImage(bad,"image/png")).toThrow();
  const huge = new Uint8Array(png); huge.set([0,0,32,0],16);
  expect(() => cleanImage(huge,"image/png")).toThrow();
  expect(() => cleanImage(png,"image/webp")).toThrow();
  const jpegBytes = jpeg.encode({width:1,height:1,data:new Uint8Array([20,30,40,255])},85).data;
  expect(() => cleanImage(jpegBytes.subarray(0,-3),"image/jpeg")).toThrow();
});
