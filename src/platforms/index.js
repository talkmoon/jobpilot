import { BossAdapter } from './boss.js';
import { Job51Adapter } from './job51.js';
import { LiepinAdapter } from './liepin.js';
import { ZhaopinAdapter } from './zhaopin.js';

export const adapters = {
  boss: new BossAdapter(),
  liepin: new LiepinAdapter(),
  zhaopin: new ZhaopinAdapter(),
  job51: new Job51Adapter(),
};
