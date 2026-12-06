import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLine, emptyState, volToDb, dbToVol, levelToDb, dbToLevel, REFRESH_QUERIES } from './parse.ts';
import { guard, effectiveCap, quickRecallCorrection, stepCorrection } from './guard.ts';

// Real lines captured from the X1700H.
const CAPTURE = `PWON
MV375
MVMAX 91
SISAT/CBL
MSDOLBY AUDIO-DSUR
PSDRC OFF
PSLFE 00
PSBAS 53
PSTRE 56
PSTONE CTRL OFF
PSDYNEQ ON
PSMULTEQ:OFF
PSDYNVOL OFF
PSCINEMA EQ.OFF
SYSMI Dolby Audio - Dolby Surround
SYSDA PCM
PSSWL 47
CVFL 50
CVC 505
CVFDL 48
CVEND
SLPOFF
ECOAUTO
DIM DIM
Z2OFF
Z2SOURCE
Z240
SSFUNSAT/CBL Fire TV Stick
SSFUNMPLAY Kodi
SSFUN END
SSSODSAT/CBL USE
SSSODCD DEL
SSQSNZMAQS1 Fire TV Stick
SSQSNZMAQS2
SSLEVC 53
SSVCTZMALIM OFF
SSVCTZMAPON LAS
SSINFAISFSV 48K
SSINFFRMAVR D400-9123-9071-9031
TFAN009490
TMANFM
SPPR 1
STBY15M
MSQUICK0`;

test('parses a real capture', () => {
  const st = emptyState();
  for (const l of CAPTURE.split('\n')) applyLine(st, l);
  assert.equal(st.power, true);
  assert.equal(st.volume, -42.5);
  assert.equal(st.volumeMax, 11);
  assert.equal(st.source, 'SAT/CBL');
  assert.equal(st.surround, 'DOLBY AUDIO-DSUR');
  assert.equal(st.ps['TONE CTRL'], 'OFF');
  assert.equal(st.ps['CINEMA EQ'], 'OFF');
  assert.equal(st.ps.MULTEQ, 'OFF');
  assert.equal(st.ps.BAS, '53');
  assert.equal(st.ps.SWL, '47');
  assert.deepEqual(st.channels, { FL: 0, C: 0.5, FDL: -2 });
  assert.equal(st.zone2.power, false);
  assert.equal(st.zone2.source, 'SOURCE');
  assert.equal(st.zone2.volume, -40);
  assert.equal(st.inputs['SAT/CBL'].name, 'Fire TV Stick');
  assert.equal(st.inputs['SAT/CBL'].hidden, false);
  assert.equal(st.inputs.CD.hidden, true);
  assert.deepEqual(st.quickNames, ['Fire TV Stick', '', '', '']);
  assert.equal(st.setupLevels.C, 3);
  assert.equal(st.volumeLimit, 'OFF');
  assert.equal(st.powerOnLevel, 'LAS');
  assert.equal(st.sampleRate, '48K');
  assert.equal(st.firmware.AVR, 'D400-9123-9071-9031');
  assert.equal(st.tuner.freq, '009490');
  assert.equal(st.sleep, 0);
  assert.equal(st.eco, 'AUTO');
  assert.equal(st.dimmer, 'DIM');
  assert.equal(st.quick, 0);
});

test('NON audio info means unknown', () => {
  const st = emptyState();
  applyLine(st, 'SSINFAISFSV 48K');
  applyLine(st, 'SSINFAISFSV 441');
  assert.equal(st.sampleRate, '44.1K'); // telnet sends 44.1 kHz as tenths
  applyLine(st, 'SSINFAISFSV NON');
  assert.equal(st.sampleRate, null);
});

test('change detection', () => {
  const st = emptyState();
  assert.equal(applyLine(st, 'MV40'), true);
  assert.equal(applyLine(st, 'MV40'), false);
  assert.equal(applyLine(st, 'PSDYNEQ ON'), true);
  assert.equal(applyLine(st, 'PSDYNEQ ON'), false);
});

test('volume conversions', () => {
  assert.equal(volToDb('80'), 0);
  assert.equal(volToDb('375'), -42.5);
  assert.equal(dbToVol(-42.5), '375');
  assert.equal(dbToVol(-40), '40');
  assert.equal(dbToVol(-79.5), '005');
  assert.equal(dbToVol(50), '98');
  assert.equal(levelToDb('38'), -12);
  assert.equal(dbToLevel(1.5), '515');
  assert.equal(dbToLevel(99), '62');
});

test('guard blocks dangerous commands', () => {
  const st = emptyState();
  for (const c of ['SYRST', 'NSRBT', 'SYPANEL LOCK ON', 'FOO', 'MV40\rSYRST', 'SSFUN SAT/CBL x']) {
    assert.equal(guard(c, st, -10).ok, false, c);
  }
  assert.deepEqual(guard('psdyneq on', st, -10), { ok: true, cmd: 'PSDYNEQ ON' });
  assert.deepEqual(guard('SSFUN ?', st, -10), { ok: true, cmd: 'SSFUN ?' });
  assert.deepEqual(guard('SYMO', st, -10), { ok: true, cmd: 'SYMO' });
});

test('guard enforces the volume cap', () => {
  const st = emptyState();
  assert.deepEqual(guard('MV98', st, -10), { ok: true, cmd: 'MV70' });
  assert.deepEqual(guard('MV50', st, -10), { ok: true, cmd: 'MV50' });
  st.volume = -10;
  assert.equal(guard('MVUP', st, -10).ok, false);
  st.volume = -20;
  assert.equal(guard('MVUP', st, -10).ok, true);
  assert.deepEqual(guard('Z280', st, -10), { ok: true, cmd: 'Z270' });
  st.volumeLimit = '060';
  assert.equal(effectiveCap(-10, st), -20);
  st.volumeLimit = 'OFF';
  assert.equal(effectiveCap(-10, st), -10);
});

test('setup proxy strips dangerous extra params', async () => {
  const { safeExtra } = await import('./setup.ts');
  assert.deepEqual(safeExtra('general', 11, { opt1: '2' }), {});
  assert.deepEqual(safeExtra('audio', 9, { opt1: '1' }), {});
  assert.deepEqual(safeExtra('audio', 10, { opt1: '3', opt2: '9', evil: 'x' }), { opt1: '3', opt2: '0' });
  assert.deepEqual(safeExtra('audio', 10, { opt1: '2&type=11' }), {});
});

test('setup write validation', async () => {
  const { validateWrite } = await import('./setup.ts');
  const ok = (s: string, t: number, x: string) => assert.equal(validateWrite(s, t, x, -10), null, x);
  const bad = (s: string, t: number, x: string) => assert.notEqual(validateWrite(s, t, x, -10), null, x);
  ok('inputs', 3, '<Source index="5">Kodi</Source>');
  ok('speakers', 5, '<List><Speaker index="1">35</Speaker></List>');
  ok('audio', 7, '<Limit>70</Limit>');
  ok('audio', 7, '<PowerOnLevel>99</PowerOnLevel>');
  ok('audio', 7, '<PowerOnLevel>50</PowerOnLevel>');
  bad('audio', 7, '<PowerOnLevel>90</PowerOnLevel>');
  bad('general', 4, '<PowerOnVolume>85</PowerOnVolume>');
  bad('speakers', 5, '<SetDefaults></SetDefaults>');
  bad('audio', 10, '<GraphicEQ><SetDefaults>1</SetDefaults></GraphicEQ>');
  bad('globals', 8, '<SetupLock>1</SetupLock>');
  bad('inputs', 3, '<Hide index="1">2</Hide>');
  bad('inputs', 3, '<Source index="1">a</Source><Reboot>1</Reboot>');
  bad('general', 11, '<AutoUpdate>1</AutoUpdate>');
  ok('speakers', 2, '<AmpAssign><AssignMode>10</AssignMode></AmpAssign>');
  ok('speakers', 2, '<AmpAssign><AssignMode>2</AssignMode></AmpAssign>');
  bad('speakers', 2, '<AmpAssign><AssignMode>16</AssignMode></AmpAssign>');
  bad('speakers', 2, '<AmpAssign><CustomSettings><Terminal index="1">1</Terminal></CustomSettings></AmpAssign>');
  bad('speakers', 2, '<AssignMode>10</AssignMode>');
  ok('speakers', 8, '<FrontSpeaker>3</FrontSpeaker>');
  bad('speakers', 8, '<FrontSpeaker>4</FrontSpeaker>');
  bad('speakers', 8, '<FrontSpeaker>1<SpeakerPreset>2</SpeakerPreset></FrontSpeaker>');
});

test('sleep timer clears when the main zone turns off', () => {
  const st = emptyState();
  applyLine(st, 'SLP021');
  assert.equal(st.sleep, 21);
  applyLine(st, 'ZMOFF');
  assert.equal(st.sleep, 0);
});

test('active channels follow the latest CV? reply; installed speakers from setup XML', async () => {
  const { installedFromLevelsXml } = await import('./parse.ts');
  const st = emptyState();
  for (const l of ['CVFL 50', 'CVFR 50', 'CVFDL 50', 'CVFDR 50', 'CVEND']) applyLine(st, l);
  assert.deepEqual(st.activeChannels, ['FL', 'FR', 'FDL', 'FDR']);
  applyLine(st, 'MSDOLBY AUDIO-DD');
  for (const l of ['CVFL 50', 'CVFR 50', 'CVC 50', 'CVEND']) applyLine(st, l);
  assert.deepEqual(st.activeChannels, ['FL', 'FR', 'C']);
  assert.equal(st.channels.FDL, 0); // last known trim is kept
  const xml = '<Levels><List><Speaker index="0" display="3">0</Speaker><Speaker index="26" display="3">40</Speaker><Speaker index="30" display="3">-30</Speaker></List></Levels>';
  assert.deepEqual(installedFromLevelsXml(xml), ['FL', 'FDL', 'SW']);
});

test('video / network writes: allowed ones pass, IP settings never', async () => {
  const { validateWrite, WRITABLE } = await import('./setup.ts');
  assert.equal(validateWrite('video', 3, '<ARC>1</ARC>', -10), null);
  assert.equal(validateWrite('video', 11, '<Value index="1">2</Value>', -10), null);
  assert.equal(validateWrite('network', 9, '<AirPlay>2</AirPlay>', -10), null);
  assert.notEqual(validateWrite('network', 4, '<Settings><DHCP>2</DHCP></Settings>', -10), null);
  assert.ok(!WRITABLE.network.includes(4));
  assert.ok(!WRITABLE.account);
});

test('IP settings can be read but never written', async () => {
  const { SetupApi } = await import('./setup.ts');
  const api = new SetupApi('127.0.0.1', '/tmp');
  assert.equal(api.canRead('network', 4), true);
  assert.equal(api.canWrite('network', 4), false);
  assert.equal(api.canRead('network', 7), false); // diagnostics runs a test on read
  assert.equal(api.canRead('general', 11), false);
});

test('HDMI video signal info', async () => {
  const { decodeVideo, learnFromInformation } = await import('./signal.ts');
  const st = emptyState();
  for (const l of ['SYSDVIN 4K24', 'SYSDVOUT 4K24', 'SYSDV END', 'SSINFSIGHDR IHDR10', 'SSINFSIGHDR OHDR10',
    'SSINFSIGCOS 99', 'SSINFSIGPIX 22', 'SSINFSIGFRL I---', 'SSINFSIGFRL O---', 'SSINFAISFOR 3/2/.1']) applyLine(st, l);
  assert.deepEqual(st.video, { resIn: '4K24', resOut: '4K24', hdrIn: 'HDR10', hdrOut: 'HDR10', cos: '99', pix: '22', frlIn: '---', frlOut: '---' });
  assert.equal(st.audioFormat, '3/2/.1');
  // HEOS 3.139.174 sends a name instead, with the display's logo characters in front of "Atmos".
  applyLine(st, 'SSINFAISFOR \x02\x07Atmos');
  assert.equal(st.audioFormat, 'Atmos');
  // The pushed SSFUNGAR list isn't input renames.
  const before = Object.keys(st.inputs).length;
  for (const l of ['SSFUNGARBD Videocore', 'SSFUNGARSAT/CBL Fire TV Stick', 'SSFUNGAR END']) applyLine(st, l);
  assert.equal(Object.keys(st.inputs).length, before);
  // The Information page also emits the tuner region, which must not replace the model.
  applyLine(st, 'SYMOAVR-X1700HUSA'); applyLine(st, 'SYMODTUN USA');
  assert.equal(st.model, 'AVR-X1700HUSA');
  const codes = { cos: { '9': 'BT.2020' }, pix: { '2': '10bits' } };
  const v = decodeVideo(st.video, codes)!;
  assert.deepEqual(v.out, { res: '4K24', hdr: 'HDR10', color: 'BT.2020', depth: '10bits', frl: null });
  assert.equal(v.unknown, false);
  // An unknown code is flagged, then learned from the Information page XML (input side, output side).
  applyLine(st, 'SSINFSIGCOS 44');
  assert.equal(decodeVideo(st.video, codes)!.unknown, true);
  const xml = '<HDMISignalInfo><ColorSpace>YCbCr 4:2:0 -&gt; YCbCr 4:2:0</ColorSpace><PixelDepth>10bits -&gt; 10bits</PixelDepth></HDMISignalInfo>';
  assert.equal(learnFromInformation(xml, st.video, codes), true);
  assert.equal(decodeVideo(st.video, codes)!.out.color, 'YCbCr 4:2:0');
  // No HDMI video: nothing to show.
  applyLine(st, 'SYSDVIN ---'); applyLine(st, 'SYSDVOUT ---');
  assert.equal(decodeVideo(st.video, codes), null);
});

test('tuner frequency ignores status words', () => {
  const st = emptyState();
  applyLine(st, 'TFAN009510');
  applyLine(st, 'TFANCMP'); // "tuning complete"
  assert.equal(st.tuner.freq, '009510');
});

test('tuner presets: list parsing and store/recall guard', () => {
  const st = emptyState();
  applyLine(st, 'OPTPN01         009210');
  applyLine(st, 'OPTPN13 KQED    009510');
  assert.deepEqual(st.tuner.presets['01'], { name: '', freq: '009210' });
  assert.deepEqual(st.tuner.presets['13'], { name: 'KQED', freq: '009510' });
  const ok = (c: string) => guard(c, st, -10).ok;
  assert.equal(ok('TPANMEM13'), false); // ignored by the receiver unless Tuner is the input
  assert.equal(ok('TFANUP'), false);
  assert.equal(ok('TPAN?'), true); // queries are fine
  st.source = 'TUNER';
  assert.equal(ok('TPANMEM13'), true);
  assert.equal(ok('TPAN56'), true);
  assert.equal(ok('OPTPN ?'), true);
  assert.equal(ok('TPANMEM'), false); // opens the receiver's memory prompt
  assert.equal(ok('TPANMEM57'), false);
  assert.equal(ok('TPANMEM00'), false);
  assert.equal(ok('TPAN57'), false);
  assert.equal(ok('TFANUP'), true);
  assert.equal(ok('TMANFM'), true);
});

test('tuner preset name / number validation', async () => {
  const { validName, validPreset } = await import('./tuner-presets.ts');
  assert.equal(validName('KQED'), true);
  assert.equal(validName(''), true); // clears the name
  assert.equal(validName('TOOLONG99'), false); // receiver limit is 8
  assert.equal(validName('Café'), false); // plain ASCII only
  assert.equal(validName('a\nb'), false);
  assert.equal(validName('<script>'), false);
  assert.equal(validPreset(1), true);
  assert.equal(validPreset(56), true);
  assert.equal(validPreset(0), false);
  assert.equal(validPreset(57), false);
  assert.equal(validPreset(1.5), false);
});

test('audio delay is PSDELAY (PSDEL is a different parameter)', () => {
  const st = emptyState();
  assert.equal(applyLine(st, 'PSDELAY 045'), true);
  assert.equal(st.ps.DELAY, '045');
  applyLine(st, 'PSDEL 000');
  assert.equal(st.ps.DELAY, '045');
  assert.equal(st.ps.DEL, '000');
  assert.ok(REFRESH_QUERIES.includes('PSDELAY ?'));
  assert.equal(guard('PSDELAY 045', st, -10).ok, true);
});

test('Quick Select recall above the cap is brought back down', () => {
  assert.equal(quickRecallCorrection('MV70', -20), 'MV60'); // -10 dB recalled, cap -20 dB
  assert.equal(quickRecallCorrection('MV355', -20), null); // -44.5 dB is fine
  assert.equal(quickRecallCorrection('MVMAX 98', -20), null); // not a volume report
  assert.equal(quickRecallCorrection('Z270', -20), 'Z260');
  assert.equal(quickRecallCorrection('MUON', -20), null);
});

test('snap to step carries an in-between volume on to the next step', () => {
  // -30 -> -29.5 (remote up): 1 dB -> -29, 2 dB -> -28
  assert.equal(stepCorrection('MV505', -30, 1, -10), 'MV51');
  assert.equal(stepCorrection('MV505', -30, 2, -10), 'MV52');
  // going down: -30 -> -30.5 -> -31 / -32
  assert.equal(stepCorrection('MV495', -30, 1, -10), 'MV49');
  assert.equal(stepCorrection('MV495', -30, 2, -10), 'MV48');
  // 2 dB, from an odd value: -29 -> -28.5 goes to -28, -29 -> -29.5 goes to -30
  assert.equal(stepCorrection('MV515', -29, 2, -10), 'MV52');
  assert.equal(stepCorrection('MV505', -29, 2, -10), 'MV50');
  // already on a step, 0.5 dB step, unknown previous value, or not a volume report: nothing
  assert.equal(stepCorrection('MV51', -30, 1, -10), null);
  assert.equal(stepCorrection('MV505', -30, 0.5, -10), null);
  assert.equal(stepCorrection('MV505', null, 1, -10), null);
  assert.equal(stepCorrection('MVMAX 985', -30, 1, -10), null);
  assert.equal(stepCorrection('Z2505', -30, 1, -10), null);
  // never raised past the cap; lowering is always fine
  assert.equal(stepCorrection('MV695', -11, 2, -10.5), null); // -10.5 -> -10 would pass the cap
  assert.equal(stepCorrection('MV715', -8, 2, -10), 'MV70'); // above the cap, going down
  assert.equal(stepCorrection('MV005', -79, 2, -10), 'MV00'); // -79.5 -> -80
});

test('Bluetooth transmitter: on/off and output mode are separate replies', () => {
  const st = emptyState();
  assert.equal(applyLine(st, 'BTTX ON'), true);
  assert.equal(applyLine(st, 'BTTX BT'), true);
  assert.equal(st.btTx, 'ON');
  assert.equal(st.btOutput, 'BT');
  applyLine(st, 'BTTX SP');
  assert.equal(st.btOutput, 'SP');
  assert.equal(st.btTx, 'ON');
});

test('audio map grids', async () => {
  const { parseAudioMap } = await import('./audio-map.ts');
  // Real reply (trimmed): PCM 2.0 in, Dolby Surround on a 5.1.2 Front Dolby layout.
  const xml = `<rx><cmd><name>GetInputSignal</name><list>
<param name="inputsiga1" control="1">FHL</param><param name="inputsigb1" control="1">LFE</param>
<param name="inputsigc1" control="0"></param><param name="inputsigb2" control="2">FL</param>
<param name="inputsigd2" control="2">FR</param><param name="inputsigc4" control="1">SB</param>
</list></cmd><cmd><name>GetActiveSpeaker</name><list>
<param name="activespa1" control="2">FDL</param><param name="activespb1" control="2">SW</param>
<param name="activespc2" control="2">C</param><param name="activespd3" control="2">SR</param>
<param name="activespa4" control="0"></param><param name="activespe4" control="0"></param>
</list></cmd></rx>`;
  const m = parseAudioMap(xml)!;
  assert.equal(m.input.length, 4);
  assert.deepEqual(m.input[0], [{ ch: 'FHL', on: false }, { ch: 'LFE', on: false }, null, null, null]);
  assert.deepEqual(m.input[1][1], { ch: 'FL', on: true });
  assert.deepEqual(m.input[3][2], { ch: 'SB', on: false });
  assert.equal(m.output.length, 3); // the empty fourth row is dropped
  assert.deepEqual(m.output[0][0], { ch: 'FDL', on: true });
  assert.deepEqual(m.output[2][3], { ch: 'SR', on: true });
  assert.equal(parseAudioMap('<rx><cmd><list></list></cmd></rx>'), null);
});

test('audio info lines', async () => {
  const { audioInfoLines } = await import('./audio-map.ts');
  // Real reply: the signal text is space-padded.
  const xml = `<rx><cmd><name>GetAudioInfo</name><list>
<param name="signal" control="1">PCM                  </param>
<param name="fs" control="1">48 kHz</param>
</list></cmd></rx>`;
  assert.deepEqual(audioInfoLines(xml), ['SYSDA PCM', 'SSINFAISFSV 48K']);
  assert.deepEqual(audioInfoLines(xml.replace('48 kHz', '44.1 kHz')), ['SYSDA PCM', 'SSINFAISFSV 44.1K']);
  assert.deepEqual(audioInfoLines(xml.replace('48 kHz', '')), ['SYSDA PCM', 'SSINFAISFSV NON']);
  assert.deepEqual(audioInfoLines('<rx></rx>'), []);
  const st = emptyState();
  applyLine(st, 'SYSDA Unknown');
  for (const l of audioInfoLines(xml)) applyLine(st, l);
  assert.equal(st.decoder, 'PCM');
  assert.equal(st.sampleRate, '48K');
});
