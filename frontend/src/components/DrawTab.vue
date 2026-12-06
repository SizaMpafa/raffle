<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { api } from '../api';
import { refreshStats, toast } from '../store';
import { FEES, LABEL, SHORT, money, ord, fullName, today } from '../util';

const R10_PRIZE = 'R250 house/car raffle ticket';
const TYPES = ['five_rand', 'ten_rand', 'ais_atr'];

/* ---------- state ---------- */
const type = ref('five_rand');        // which raffle we are looking at / drawing
const joining = ref('five_rand');     // which raffle(s) the next person joins: five_rand | ten_rand | both | ais_atr
const date = ref(today());
const day = ref({ five_rand: null, ten_rand: null, ais_atr: null });
const loadError = ref('');

const search = ref('');
const suggestions = ref([]);
const showNew = ref(false);
const form = reactive({ name: '', surname: '', phone: '', email: '' });
const saving = ref(false);

const wc = reactive({ five_rand: 1, ten_rand: 3, ais_atr: 3 });   // number of winners per raffle
const prizes = reactive({ five_rand: ['', '', ''] });  // R5 only: one prize per winner position. R10 and AIS prizes are set by the server.
const setup = reactive({ fee: 20, bookPrice: 380 });   // AIS vs ATR settings (copied from the raffle once it exists)
const settingUp = ref(false);
const drawing = ref(false);
const bowlText = ref('');
const drawError = ref('');   // stays on screen (a toast disappears too fast to read)

/* ---------- derived ---------- */
const isAis = computed(() => type.value === 'ais_atr');
const other = computed(() => (type.value === 'five_rand' ? 'ten_rand' : 'five_rand'));   // for the R5/R10 "also in" counter
const raffle = computed(() => day.value[type.value]);
const aisRaffle = computed(() => day.value.ais_atr);
const entries = computed(() => raffle.value?.entries ?? []);
const locked = computed(() => raffle.value?.status === 'drawn');
const plan = computed(() => raffle.value?.plan ?? null);
const fee = computed(() => (isAis.value ? (raffle.value?.entry_fee ?? setup.fee) : FEES[type.value]));
const feeLocked = computed(() => !!aisRaffle.value && (aisRaffle.value.entries.length > 0 || aisRaffle.value.status === 'drawn'));
const showAisSetup = computed(() => type.value === 'ais_atr' || joining.value === 'ais_atr');
const targets = computed(() => (joining.value === 'both' ? ['five_rand', 'ten_rand'] : [joining.value]));
const canAdd = computed(() => !targets.value.includes('ais_atr') || !!aisRaffle.value);
const maxPick = computed(() => (isAis.value ? Math.max(plan.value?.maxWinners ?? 1, 1) : 3));
const k = computed(() => (isAis.value ? Math.min(wc.ais_atr, maxPick.value) : wc[type.value]));
const canDraw = computed(() => !drawing.value && !locked.value && entries.value.length >= k.value
  && (!isAis.value || (!!raffle.value && (plan.value?.maxWinners ?? 0) >= 1)));

const bothCount = computed(() => {
  const ids = new Set((day.value[other.value]?.entries ?? []).map((e) => e.participant_id));
  return entries.value.filter((e) => ids.has(e.participant_id)).length;
});

// money left for the collective once the chosen prizes are paid (AIS vs ATR)
const aisLeft = computed(() => (plan.value
  ? plan.value.raised - plan.value.tiers.slice(0, k.value).reduce((sum, t) => sum + t.covered, 0)
  : 0));

// what the next prize costs to unlock, in rands and in papers
const nextUnlock = computed(() => {
  const p = plan.value, b = raffle.value?.book_price;
  if (!isAis.value || !p || !b || locked.value) return null;
  const steps = [
    [b / 4, 'a 25% prize'],
    [b / 2, 'a 50% prize'],
    [b, 'a free book (100% off)'],
    [b * 1.5, 'a 2nd winner with 50% off'],
    [b * 1.75, 'a 3rd winner with 25% off'],
  ];
  const next = steps.find(([need]) => need > p.raised);
  if (!next) return null;
  const more = Math.round((next[0] - p.raised) * 100) / 100;
  return { more, papers: Math.ceil(more / fee.value), label: next[1] };
});

const joinMeta = computed(() => {
  if (joining.value === 'both') return 'One paper goes in the R5 bowl and one in the R10 bowl, R15 in total. Each raffle is still drawn on its own.';
  if (joining.value === 'ais_atr') {
    return aisRaffle.value
      ? `One paper goes in the AIS vs ATR bowl (${money(aisRaffle.value.entry_fee)}).`
      : 'Start the AIS vs ATR raffle in step 1 first. Its entry fee and book price are set there.';
  }
  return `One paper goes in the ${LABEL[joining.value]} bowl (${money(FEES[joining.value])}).`;
});

const drawLabel = computed(() => {
  if (locked.value) return 'Already drawn';
  if (isAis.value) {
    if (!raffle.value) return 'Start the raffle first';
    if (!plan.value?.maxWinners) return 'Not enough raised for a prize yet';
  }
  if (entries.value.length < k.value) return `Need at least ${k.value} ${k.value === 1 ? 'person' : 'people'}`;
  return 'Shake the bowl and draw';
});

/* ---------- loading the day ---------- */
let loadSeq = 0;
async function loadDay() {
  const seq = ++loadSeq;
  try {
    const d = await api.day(date.value);
    if (seq === loadSeq) { day.value = d; loadError.value = ''; }
  } catch (e) {
    if (seq === loadSeq) loadError.value = e.message;
  }
}
onMounted(loadDay);

watch(date, (v) => {
  if (!v) { date.value = today(); return; }
  if (drawing.value) return;
  bowlText.value = '';
  drawError.value = '';
  loadDay();
});
watch(type, () => { if (!drawing.value) { bowlText.value = ''; drawError.value = ''; } });

// show the saved AIS settings once the raffle exists
watch(aisRaffle, (r) => { if (r) { setup.fee = r.entry_fee; setup.bookPrice = r.book_price; } });
// as money comes in, offer as many winners as the raffle can afford (the organiser can still lower it)
watch(() => plan.value?.maxWinners, (m) => { if (m) wc.ais_atr = m; });

function pickRaffle(t) {
  if (drawing.value) return;
  type.value = t;
  joining.value = t;
}

/* ---------- AIS vs ATR set-up ---------- */
async function saveSetup() {
  if (settingUp.value) return;
  const price = Number(setup.bookPrice);
  if (!(price > 0)) { toast('Enter the book price first.'); return; }
  settingUp.value = true;
  try {
    const existed = !!aisRaffle.value;
    day.value = await api.setAis({ date: date.value, fee: setup.fee, bookPrice: price });
    toast(existed ? 'AIS vs ATR settings saved.' : `AIS vs ATR raffle started at ${money(setup.fee)} a paper.`);
  } catch (e) {
    toast(e.message);
  } finally {
    settingUp.value = false;
  }
}

/* ---------- search ---------- */
let searchTimer;
let searchSeq = 0;
watch(search, (q) => {
  clearTimeout(searchTimer);
  if (!q.trim()) { suggestions.value = []; return; }
  showNew.value = false;
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    try {
      const r = await api.search(q.trim());
      if (seq === searchSeq) suggestions.value = r;
    } catch (e) {
      if (seq === searchSeq) { suggestions.value = []; toast(e.message); }
    }
  }, 200);
});

const inRaffle = (t, pid) => !!day.value[t]?.entries.some((e) => e.participant_id === pid);
const otherTags = (pid) => TYPES.filter((t) => t !== type.value && inRaffle(t, pid)).map((t) => SHORT[t]).join(', ');
const allIn = (p) => targets.value.every((t) => inRaffle(t, p.participant_id));
function tagsFor(p) {
  const t = [];
  if (inRaffle('five_rand', p.participant_id)) t.push('R5');
  if (inRaffle('ten_rand', p.participant_id)) t.push('R10');
  if (inRaffle('ais_atr', p.participant_id)) t.push('AIS vs ATR');
  return t.length ? `in ${t.join(', ')} today` : 'returning';
}
const pretty = (s) => s.replace('five_rand', 'R5').replace('ten_rand', 'R10').replace('ais_atr', 'AIS vs ATR');

/* ---------- adding people ---------- */
async function submitEntry(extra, label) {
  try {
    const r = await api.addEntry({ date: date.value, types: targets.value, ...extra });
    const added = r.added.map((t) => LABEL[t]);
    let msg = added.length ? `${label} added to the ${added.join(' and ')}.` : `${label}: ${r.skipped.map(pretty).join(', ')}.`;
    if (added.length && r.skipped.length) msg += ` (${r.skipped.map(pretty).join(', ')})`;
    toast(msg);
    search.value = ''; suggestions.value = []; showNew.value = false;
    Object.assign(form, { name: '', surname: '', phone: '', email: '' });
    await loadDay();
    refreshStats();
  } catch (e) {
    toast(e.code === 'DUPLICATE_NAME' ? 'That name is already on the list. Search for them and click their name.' : e.message);
  }
}

async function addExisting(p) {
  if (saving.value) return;
  saving.value = true;
  try { await submitEntry({ participantId: p.participant_id }, fullName(p)); }
  finally { saving.value = false; }
}

function openNew() {
  const parts = search.value.trim().split(/\s+/);
  form.name = parts[0] || '';
  form.surname = parts.slice(1).join(' ');
  form.phone = ''; form.email = '';
  suggestions.value = [];
  showNew.value = true;
  setTimeout(() => document.getElementById(form.name ? 'nSurname' : 'nName')?.focus(), 0);
}

async function saveNew() {
  if (saving.value) return;
  const name = form.name.trim(), surname = form.surname.trim();
  if (!name || !surname) { toast('Name and surname are both needed.'); return; }
  saving.value = true;
  try {
    // Two different people can share a name, so ask rather than silently merging.
    const same = (await api.search(`${name} ${surname}`))
      .filter((p) => p.name.toLowerCase() === name.toLowerCase() && p.surname.toLowerCase() === surname.toLowerCase());
    if (same.length) {
      const hint = same[0].phone ? ` (phone ends ${same[0].phone.slice(-3)})` : '';
      const sameOne = window.confirm(
        `${name} ${surname} is already on the list${hint}.\n\nOK = same person, use the existing record.\nCancel = a different person with the same name, add as new.`);
      if (sameOne) { await submitEntry({ participantId: same[0].participant_id }, `${name} ${surname}`); return; }
    }
    // allowSameName is only true when the organiser just said "different person, same name"
    await submitEntry({ participant: { name, surname, phone: form.phone, email: form.email }, allowSameName: same.length > 0 }, `${name} ${surname}`);
  } catch (e) {
    toast(e.message);
  } finally {
    saving.value = false;
  }
}

async function remove(e) {
  try {
    await api.removeEntry(e.entry_id);
    await loadDay();
    refreshStats();
  } catch (err) {
    toast(err.message);
    loadDay();
  }
}

/* ---------- the draw ---------- */
async function doDraw() {
  if (!canDraw.value) return;
  const t = type.value, d = date.value, count = k.value;
  let list = null;   // only R5 sends prizes: R10 and AIS vs ATR prizes are decided by the server
  if (t === 'five_rand') {
    list = prizes.five_rand.slice(0, count).map((x) => x.trim());
    for (let i = 0; i < count; i++) {
      if (list[i]) continue;
      toast(`Add the prize for ${ord(i)} place first.`);
      document.getElementById('pz' + i)?.focus();
      return;
    }
  }
  const aisNote = t === 'ais_atr'
    ? `\n\nPrizes: ${plan.value.tiers.slice(0, count).map((x) => `${ord(x.place - 1)} ${x.percent}% off`).join(', ')}.`
    : '';
  // A draw can never be undone, so make an accidental tap harmless.
  if (!window.confirm(`Draw ${count} winner${count > 1 ? 's' : ''} from ${entries.value.length} papers in the ${LABEL[t]}? This cannot be undone.${aisNote}`)) return;

  const names = entries.value.map(fullName);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const minMs = reduce ? 400 : 2600;
  const started = Date.now();
  drawing.value = true;
  drawError.value = '';
  // The flicker is only theatre. The winners are chosen by the database, not by this animation.
  const flick = setInterval(() => { bowlText.value = names[Math.floor(Math.random() * names.length)]; }, 90);
  try {
    const result = await api.draw({ date: d, type: t, winnerCount: count, ...(list ? { prizes: list } : {}) });
    await new Promise((r) => setTimeout(r, Math.max(0, minMs - (Date.now() - started))));
    day.value = result;
    const w = result[t].winners;
    bowlText.value = `${fullName(w[0])}${w.length > 1 ? ` and ${w.length - 1} more` : ''}`;
    refreshStats();
  } catch (e) {
    bowlText.value = '';
    drawError.value = e.message;
    await loadDay();
  } finally {
    clearInterval(flick);
    drawing.value = false;
  }
}
</script>

<template>
  <section class="grid">
    <div class="panel">
      <h2>1. Pick the date and the raffle to draw</h2>
      <div class="seg" role="group" aria-label="Raffle type">
        <button class="r5" :aria-pressed="type === 'five_rand'" :disabled="drawing" @click="pickRaffle('five_rand')">R5 raffle</button>
        <button class="r10" :aria-pressed="type === 'ten_rand'" :disabled="drawing" @click="pickRaffle('ten_rand')">R10 raffle</button>
        <button class="ais" :aria-pressed="type === 'ais_atr'" :disabled="drawing" @click="pickRaffle('ais_atr')">AIS vs ATR</button>
      </div>
      <div style="margin-top:12px">
        <label class="f" for="rdate">Date</label>
        <input class="in" type="date" id="rdate" v-model="date" :disabled="drawing">
      </div>
      <p class="muted" style="margin:10px 0 0">{{ LABEL[type] }} costs {{ money(fee) }} a paper. Winners are drawn from this raffle only.</p>
      <p v-if="loadError" class="err" role="alert">{{ loadError }}</p>

      <div v-if="showAisSetup" class="newform" data-test="ais-setup">
        <div>
          <div class="f" style="margin-bottom:4px">AIS vs ATR entry fee</div>
          <div class="seg" role="group" aria-label="AIS vs ATR entry fee">
            <button class="ais" :aria-pressed="setup.fee === 10" :disabled="feeLocked || settingUp" @click="setup.fee = 10">R10</button>
            <button class="ais" :aria-pressed="setup.fee === 20" :disabled="feeLocked || settingUp" @click="setup.fee = 20">R20</button>
          </div>
        </div>
        <div>
          <label class="f" for="bookPrice">Book price (R)</label>
          <input class="in" id="bookPrice" type="number" min="1" step="1" inputmode="decimal" v-model.number="setup.bookPrice"
                 :disabled="aisRaffle?.status === 'drawn' || settingUp">
        </div>
        <p class="muted full" style="margin:0">
          {{ feeLocked ? 'The fee is locked because people have entered. The book price can still change until the draw.' : 'Preferably R20. The fee locks once the first person enters.' }}
        </p>
        <div class="full row">
          <button class="btn" :disabled="settingUp || aisRaffle?.status === 'drawn'" @click="saveSetup">
            {{ settingUp ? 'Saving…' : (aisRaffle ? 'Save changes' : 'Start this raffle') }}
          </button>
        </div>
      </div>

      <h3>2. Add people as they pay</h3>
      <div style="font-size:14px;font-weight:600;margin-bottom:4px">They are joining</div>
      <div class="seg" role="group" aria-label="Which raffles they are joining">
        <button class="r5" :aria-pressed="joining === 'five_rand'" @click="joining = 'five_rand'">R5</button>
        <button class="r10" :aria-pressed="joining === 'ten_rand'" @click="joining = 'ten_rand'">R10</button>
        <button class="rb" :aria-pressed="joining === 'both'" @click="joining = 'both'">Both (R15)</button>
        <button class="ais" :aria-pressed="joining === 'ais_atr'" @click="joining = 'ais_atr'">AIS vs ATR</button>
      </div>
      <p class="muted" style="margin:8px 0 12px">{{ joinMeta }}</p>

      <label class="f" for="search">Search by name</label>
      <input class="in" id="search" type="search" v-model="search" placeholder="Start typing a name or surname" autocomplete="off" :disabled="!canAdd">
      <div class="sugg" v-if="search.trim() && !showNew && canAdd">
        <button v-for="p in suggestions" :key="p.participant_id" :disabled="allIn(p) || saving" @click="addExisting(p)">
          <span>{{ p.name }} {{ p.surname }}</span>
          <span class="muted">{{ tagsFor(p) }}<template v-if="p.phone"> · ends {{ p.phone.slice(-3) }}</template></span>
        </button>
        <button :disabled="saving" @click="openNew"><span class="new">Name not in the list? Add "{{ search.trim() }}" as a new person</span></button>
      </div>

      <div v-if="showNew" class="newform">
        <div><label class="f" for="nName">Name</label><input class="in" id="nName" v-model="form.name"></div>
        <div><label class="f" for="nSurname">Surname</label><input class="in" id="nSurname" v-model="form.surname"></div>
        <div><label class="f" for="nPhone">Phone (optional)</label><input class="in" id="nPhone" type="tel" v-model="form.phone"></div>
        <div><label class="f" for="nEmail">Email (optional)</label><input class="in" id="nEmail" type="email" v-model="form.email"></div>
        <div class="full row">
          <button class="btn" :disabled="saving || !canAdd" @click="saveNew">{{ saving ? 'Saving…' : 'Add to ' + (joining === 'both' ? 'both raffles' : 'this raffle') }}</button>
          <button class="btn ghost" :disabled="saving" @click="showNew = false">Cancel</button>
        </div>
      </div>

      <h3>Papers in the {{ LABEL[type] }} bowl ({{ entries.length }})</h3>
      <div class="slips">
        <span v-for="(e, i) in entries" :key="e.entry_id" class="slip"
              :class="{ won: locked && raffle.winners.some((w) => w.participant_id === e.participant_id) }"
              :style="{ '--r': ((i * 7) % 5) - 2 + 'deg' }">
          {{ e.name }} {{ e.surname }}
          <small v-if="otherTags(e.participant_id)">+ {{ otherTags(e.participant_id) }}</small>
          <button v-if="!locked && !drawing" :aria-label="`Remove ${e.name} ${e.surname} from this raffle`" @click="remove(e)">&times;</button>
        </span>
        <span v-if="!entries.length" class="muted">No papers yet. Search for a name above.</span>
      </div>
    </div>

    <div class="panel">
      <h2>3. Draw</h2>
      <div class="money">
        <div><b>{{ entries.length }}</b><span>people in the {{ LABEL[type] }}</span></div>
        <div><b>{{ money(entries.length * fee) }}</b><span>raised in this raffle</span></div>
        <div v-if="isAis"><b>{{ money(aisLeft) }}</b><span>left after prizes</span></div>
        <div v-else><b>{{ bothCount }}</b><span>also in the {{ LABEL[other] }}</span></div>
      </div>

      <div v-if="locked">
        <p class="muted" style="margin:0 0 10px">This raffle has been drawn and is locked. Pick another date to run a new one.</p>
      </div>
      <div v-else-if="isAis && !raffle">
        <p class="muted" style="margin:0 0 10px">Start this raffle in step 1 (entry fee and book price) before adding people.</p>
      </div>
      <div v-else>
        <label class="f" for="wcount">How many winners?</label>
        <select class="in" id="wcount" v-model.number="wc[type]" :disabled="drawing || (isAis && !plan?.maxWinners)" style="max-width:140px;margin-bottom:10px">
          <option v-for="n in maxPick" :key="n" :value="n">{{ n }}</option>
        </select>

        <p v-if="type === 'ten_rand'" class="muted" style="margin:0 0 8px">Every winner gets the {{ R10_PRIZE }}. Nothing to type.</p>

        <template v-else-if="type === 'five_rand'">
          <p class="muted" style="margin:0 0 8px">The distributor decides each prize on the day.</p>
          <template v-for="i in k" :key="i">
            <label class="f" :for="'pz' + (i - 1)">Prize for {{ ord(i - 1) }} place</label>
            <input class="in" :id="'pz' + (i - 1)" v-model="prizes.five_rand[i - 1]" :disabled="drawing"
                   placeholder="e.g. Dishwashing liquid" maxlength="120" style="margin-bottom:8px">
          </template>
        </template>

        <template v-else>
          <p class="muted" style="margin:0 0 8px">Prizes are discounts on the book. They are paid out of the money raised, so only what this raffle can cover is offered.</p>
          <div v-if="plan && plan.tiers.length" class="scroll">
            <table class="plan">
              <thead><tr><th>Place</th><th>Prize</th><th>Collective covers</th><th>Winner pays</th></tr></thead>
              <tbody>
                <tr v-for="t in plan.tiers" :key="t.place" :class="{ off: t.place > k }">
                  <td>{{ ord(t.place - 1) }}</td>
                  <td>{{ t.percent === 100 ? 'Free book' : t.percent + '% off' }}</td>
                  <td>{{ money(t.covered) }}</td>
                  <td>{{ money(t.youPay) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="muted" style="margin:0 0 8px">Nothing can be funded yet. The smallest prize (25% off) costs {{ money(plan?.smallestPrize ?? 0) }}.</p>
          <p v-if="nextUnlock" class="muted" style="margin:8px 0 0">
            {{ money(nextUnlock.more) }} more raised (about {{ nextUnlock.papers }} more paper{{ nextUnlock.papers === 1 ? '' : 's' }}) unlocks {{ nextUnlock.label }}.
          </p>
        </template>
      </div>

      <div class="bowl" :class="{ shake: drawing }">
        <span v-if="bowlText" class="name">{{ bowlText }}</span>
        <span v-else-if="locked" class="name">Drawn</span>
        <span v-else-if="!entries.length" class="muted">Add at least one person to fill the bowl.</span>
        <span v-else class="muted">{{ entries.length }} paper{{ entries.length === 1 ? '' : 's' }} in the bowl. Ready when you are.</span>
      </div>
      <button class="btn draw" :disabled="!canDraw" @click="doDraw">{{ drawing ? 'Drawing…' : drawLabel }}</button>
      <p v-if="drawError" class="err" role="alert">{{ drawError }}</p>

      <div v-if="locked">
        <h3>Winner{{ raffle.winners.length > 1 ? 's' : '' }}</h3>
        <div class="tickets">
          <div v-for="w in raffle.winners" :key="w.place" class="ticket" :class="{ r10: type === 'ten_rand', ais: type === 'ais_atr' }">
            <div class="stub">{{ ord(w.place - 1) }}</div>
            <div class="body"><b>{{ w.name }} {{ w.surname }}</b><span>{{ w.prize }}</span></div>
          </div>
        </div>
        <p class="muted" style="margin-top:10px">Drawn from {{ entries.length }} papers. Saved to history.</p>
      </div>
    </div>
  </section>
</template>