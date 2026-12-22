// Beta page (beta.html, /beta; linked from no page): the viral loads and Compare sites graphs with the trend and wave
// peaks recommended by the wave characteristics analysis (/analysis), to assess before the live graphs change.
// The graphs themselves are viral.js and compare.js with beta on; the method is waves.js.
import { initViral } from './viral.js';
import { compareSites } from './compare.js';

initViral(document.getElementById('beta-viral-root'), { beta: true });
compareSites(document.getElementById('beta-compare-root'), { beta: true, prefix: 'c_' });
