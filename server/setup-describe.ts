// Plain-language names for setup API requests (used in error messages and the log), and the check that tells
// whether a refused write landed anyway. Pure.

import { LEVEL_INDEX_TO_CODE } from './parse.ts';

const PAGES: Record<string, string> = {
  'globals/3': 'friendly name', 'globals/10': 'active speaker preset',
  'audio/1': 'audio menu', 'audio/3': 'subwoofer level', 'audio/4': 'surround parameters', 'audio/5': 'Restorer',
  'audio/7': 'volume settings', 'audio/9': 'Audyssey settings', 'audio/10': 'Graphic EQ',
  'speakers/2': 'Amp Assign', 'speakers/3': 'speaker config', 'speakers/4': 'speaker distances', 'speakers/5': 'speaker levels',
  'speakers/6': 'crossovers', 'speakers/7': 'bass settings', 'speakers/8': 'front speaker', 'speakers/11': 'speaker preset',
  'inputs/2': 'input assignment', 'inputs/3': 'input names', 'inputs/4': 'hidden inputs', 'inputs/5': 'input levels', 'inputs/6': 'input mode',
  'general/2': 'language', 'general/3': 'ECO settings', 'general/4': 'Zone 2 settings', 'general/6': 'zone names',
  'general/7': 'Quick Select names', 'general/10': 'front display', 'general/12': 'Information page', 'general/14': 'usage data setting',
  'video/3': 'HDMI setup', 'video/7': 'on-screen display', 'video/8': '4K/8K signal format', 'video/9': 'TV format',
  'video/11': 'HDCP setup', 'video/12': 'screen saver', 'video/13': 'HDMI upscaler',
  'network/5': 'network control', 'network/9': 'AirPlay', 'network/10': 'Spotify Connect', 'network/11': 'Roon Ready',
  'network/12': 'TIDAL Connect', 'network/13': 'Qobuz Connect',
};
export const pageName = (section: string, type: number) => PAGES[`${section}/${type}`] ?? `setup page ${section}/${type}`;

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Every element with text of its own, by path: "Distances/List/Speaker[2]" -> "210". */
export function leaves(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  const stack: string[] = [];
  for (const m of xml.matchAll(/<\?[\s\S]*?\?>|<(\/?)([A-Za-z]\w*)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (m[5] !== undefined) {
      const text = decode(m[5]).trim();
      if (text && stack.length) out.set(stack.join('/'), text);
    } else if (m[2] && m[1]) stack.pop();
    else if (m[2] && !m[4]) {
      const index = m[3].match(/\bindex="([^"]*)"/)?.[1];
      stack.push(index === undefined ? m[2] : `${m[2]}[${index}]`);
    }
  }
  return out;
}

/** Does the page, read back, hold what `written` asked for? null = can't tell (the page shows it some other way). */
export function landed(written: string, page: string): boolean | null {
  const have = leaves(page);
  const root = page.replace(/<\?[\s\S]*?\?>/g, '').match(/<([A-Za-z]\w*)/)?.[1] ?? '';
  let unknown = false;
  const want = leaves(written);
  for (const [p, v] of want) {
    // A payload starts at the page's root, just below it, or (crossovers) at an entry of its list.
    const at = [p, `${root}/${p}`, `${root}/List/${p}`].flatMap((x) => [x, `${x}/Value`]).find((x) => have.has(x));
    if (at === undefined) { unknown = true; continue; }
    if (have.get(at) !== v) return false;
  }
  return unknown || !want.size ? null : true;
}

const db = (tenths: string) => `${Number(tenths) > 0 ? '+' : ''}${Number(tenths) / 10} dB`;

/** What a write does, to follow "Couldn't ...": "turn on Graphic EQ", "set speaker levels (C +3 dB)". */
export function describeWrite(section: string, type: number, xml: string): string {
  const page = `${section}/${type}`;
  const all = [...leaves(xml)];
  const one = (tag: string) => all.find(([p]) => p === tag || p.endsWith(`/${tag}`))?.[1];
  const list = (a: string[]) => (a.length > 4 ? `${a.slice(0, 4).join(', ')} and ${a.length - 4} more` : a.join(', '));
  if (page === 'audio/10') {
    if (xml.includes('<AdjustEQ>')) return 'save a Graphic EQ curve';
    const sel = one('SpeakerSelection');
    if (sel) return `set the Graphic EQ speakers to ${({ 1: 'All', 2: 'Each', 3: 'L/R pairs' } as Record<string, string>)[sel] ?? sel}`;
    if (one('Enable')) return `turn ${one('Enable') === '1' ? 'on' : 'off'} Graphic EQ`;
  }
  if (page === 'speakers/11') return `switch to the receiver's Preset ${one('SpeakerPreset')}`;
  if (page === 'speakers/5') {
    return `set speaker levels (${list(all.map(([p, v]) => `${LEVEL_INDEX_TO_CODE[Number(p.match(/\[(\d+)\]/)?.[1])] ?? '?'} ${db(v)}`))})`;
  }
  const parts = all.map(([p, v]) => {
    const name = p.split('/').at(-1)!.replace(/\[(\w+)\]$/, ' $1').replace(/([a-z])([A-Z])/g, '$1 $2');
    return `${name}: ${v}`;
  });
  return `change ${pageName(section, type)}${parts.length ? ` (${list(parts)})` : ''}`;
}
