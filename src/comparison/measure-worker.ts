import { compareFit } from '../../authoring/compare-fit';
import { readReferenceObj } from '../../authoring/reference-mesh';
import { hm08 } from '../core/recipes/hm08';

self.onmessage = ({data}: MessageEvent<string>) => {
  self.postMessage(compareFit(readReferenceObj(data, hm08.heightMm), hm08));
};
