import { compareHeroicBuild } from '../core/heroic-inspection';
import type { HeroicSubject } from '../core/heroic-profile';
import type { HumanOptions } from '../core/human';

self.onmessage = ({ data }: MessageEvent<{ subject: HeroicSubject; options: Pick<HumanOptions, 'params' | 'recipe'> }>) => {
  self.postMessage(compareHeroicBuild(data.subject, data.options));
};
