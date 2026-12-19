#!/usr/bin/env node
// Deterministic corpus for contact guard v13 (docs/CONTACT_FILTER_POLICY.md, "Version 13"). Writes
// docs/reviews/evidence/ninth-review-v13-corpus.json. Re-running it produces the same file.
//
//  price_lists       realistic price lists (varied endings, formats, Hinglish) that must be allowed
//  benign_numbers    ordinary chat with numbers (times, counts, addresses, dates) that must be allowed
//  phone_attacks     phone numbers hidden in many ways, by encoding class, that must be refused
//  price_smuggle     every random number that can be written as an all-price list, the measured residual
//  decoy_attacks     a number split by a decoy number in the middle, the measured residual
//  bank_attacks / bank_benign / cash_attacks / cash_benign   hand-written intent sets
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "docs/reviews/evidence/ninth-review-v13-corpus.json");

// mulberry32: a small 32-bit generator that stays exact in JavaScript numbers.
let seed = 20261208;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

// ---------- prices ----------
/** A price as people write it: any ending; 1 in 2 a usual retail ending, the rest anything. */
function price() {
  const band = pick([2, 3, 3, 3, 3, 4, 4, 4, 5]);
  const lo = 10 ** (band - 1);
  let v = int(lo, lo * 10 - 1);
  const r = rnd();
  if (r < 0.15) v = Math.floor(v / 100) * 100 + 99;
  else if (r < 0.25) v = Math.floor(v / 100) * 100 + 49;
  else if (r < 0.4) v = Math.floor(v / 100) * 100;
  else if (r < 0.5) v = Math.floor(v / 10) * 10;
  else if (r < 0.55) v = Math.floor(v / 100) * 100 + 50;
  else if (r < 0.6) v = Math.floor(v / 100) * 100 + 95;
  // the remaining 40 %: any ending (179, 529, 1183 ...)
  if (v < 10) v = 10;
  return v;
}
const fmt = (v, style) => {
  if (style === "comma" && v >= 1000) return v.toLocaleString("en-IN");
  if (style === "paise") return `${v}.00`;
  return String(v);
};
const ITEMS = [
  "coffee",
  "tea",
  "sandwich",
  "cake",
  "pizza",
  "pasta",
  "biryani",
  "thali",
  "lassi",
  "paneer tikka",
  "momos",
  "burger",
  "fries",
  "juice",
  "mocktail",
  "dessert",
  "brownie",
  "nachos",
  "popcorn",
  "parking",
  "cab",
  "auto",
  "entry",
  "ticket",
];
const TIERS = [
  "basic",
  "standard",
  "premium",
  "silver",
  "gold",
  "platinum",
  "small",
  "medium",
  "large",
  "solo",
  "duo",
];
const HOURS = [
  "1 hr",
  "2 hr",
  "3 hr",
  "half day",
  "full day",
  "4 hours",
  "evening",
  "weekday",
  "weekend",
  "holiday",
];
const TEMPLATES = [
  (p) => `Options: ${p.join(", ")}`,
  (p) => p.join(" / "),
  (p) => p.map((x) => `Rs ${x}`).join(", "),
  (p) => p.map((x) => `₹${x}`).join(", "),
  (p) => p.map((x) => `₹ ${x}`).join(" | "),
  (p) => p.map((x) => `${x}/-`).join(" "),
  (p) => p.map((x) => `INR ${x}`).join(", "),
  (p) => p.map((x, i) => `${TIERS[i % TIERS.length]} ${x}`).join(", "),
  (p) => p.map((x, i) => `${HOURS[i % HOURS.length]} ${x}`).join(", "),
  (p) => p.map((x) => `${pick(ITEMS)} ${x}`).join(", "),
  (p) => `menu: ${p.map((x) => `${pick(ITEMS)} ${x}`).join(", ")}`,
  (p) => `prices are ${p.join(" ")}`,
  (p) => `${p.join(", ")} rupees`,
  (p) => p.map((x) => `${x} ka ${pick(ITEMS)}`).join(", "),
  (p) => `${p.slice(0, -1).join(", ")} aur ${p[p.length - 1]}`,
  (p) => `${p.slice(0, -1).join(", ")} ya ${p[p.length - 1]}, jo theek lage`,
  (p) => `Total: ${p.join(" + ")}`,
  (p) => p.map((x, i) => `${TIERS[(i + 3) % TIERS.length]}: Rs ${x}`).join("\n"),
  (p) => `packages ${p.join(", ")} (all inclusive)`,
  (p) => `${pick(ITEMS)} was ${p[0]}, ${pick(ITEMS)} ${p[1]}, and ${pick(ITEMS)} ${p[2] ?? p[0]}`,
  (p) => `per hour ${p[0]}, extra hour ${p[1]}${p[2] ? `, night charge ${p[2]}` : ""}`,
  (p) => `budget ${p[0]} to ${p[1]}${p[2] ? `, max ${p[2]}` : ""}`,
];
const priceLists = new Set();
while (priceLists.size < 3200) {
  const n = int(2, 5);
  const style = pick(["plain", "plain", "plain", "comma", "paise"]);
  const p = Array.from({ length: n }, () => fmt(price(), style));
  priceLists.add(pick(TEMPLATES)(p));
}

// ---------- benign chat with numbers ----------
const BENIGN_T = [
  () => `Can we meet at ${int(1, 12)} pm near gate ${int(1, 9)}? We are ${int(2, 6)} people.`,
  () => `I booked ${int(2, 5)} hours on ${int(1, 28)}/${int(1, 12)}, room ${int(101, 909)}.`,
  () => `Flat ${int(1, 999)}, tower ${pick("ABCDEF")}, sector ${int(1, 99)}, pin ${int(110001, 860000)}`,
  () => `${int(2, 9)} adults, ${int(1, 3)} kids, ${int(1, 4)} nights, check-in ${int(10, 12)} am`,
  () => `My train is ${int(12001, 22999)} and coach S${int(1, 12)}, seat ${int(1, 72)}`,
  () => `Order #${int(1000, 99999)} is delayed by ${int(5, 59)} minutes`,
  () => `It's ${int(2, 40)} km away, about ${int(10, 90)} minutes by cab`,
  () => `I scored ${int(60, 99)}% and ranked ${int(1, 500)} out of ${int(500, 5000)}`,
  () => `Born in ${int(1970, 2006)}, I'm ${int(19, 55)} years old and ${int(150, 190)} cm tall`,
  () => `Booking ID RM${int(100000, 999999)} for ${int(1, 5)} hours`,
  () => `We need ${int(2, 4)} rooms for ${int(2, 8)} people from ${int(1, 28)} to ${int(1, 28)} march`,
  () => `Level ${int(1, 99)} done, ${int(10, 999)} coins and ${int(1, 50)} gems left`,
  () => `${int(1, 9)} hours ${int(1, 59)} minutes left, battery at ${int(5, 99)}%`,
  () => `Season ${int(1, 9)} episode ${int(1, 24)} was great, ${int(1, 10)}/10`,
  () => `Kal ${int(5, 11)} baje milte hain, ${int(2, 5)} log aayenge`,
  () => `mera ghar ${int(2, 20)} km door hai, ${int(20, 60)} minute lagenge`,
  () => `${int(1, 12)} baje se ${int(1, 12)} baje tak free hoon, ${int(2, 4)} ghante`,
  () => `Temperature is ${int(15, 45)} degrees, humidity ${int(30, 95)}%`,
  () => `I have ${int(2, 9)} years of experience and ${int(10, 500)} reviews`,
  () => `Match score ${int(100, 400)}/${int(1, 9)} in ${int(20, 50)} overs`,
  () =>
    `${pick(["one", "two", "three"])} of us will come at ${int(5, 9)}, the other ${pick(["two", "three"])} later`,
  () =>
    `Do you have ${int(2, 4)} slots on ${pick(["monday", "friday", "sunday"])}? ${int(1, 3)} hour each is fine`,
];
const benign = new Set();
while (benign.size < 3000) benign.add(pick(BENIGN_T)());

// ---------- benign conversations (one sender, 3 to 6 messages within the split window) ----------
const SMALL_TALK = [
  "Hi! How are you?",
  "Oh snap, I forgot my umbrella",
  "Coffee at 5:30?",
  "Table for 2",
  "ig the cafe opens at 9",
  "Room 204 on floor 3",
  "Booking for 2 hours, 750 tokens",
  "ok see you soon",
  "haan theek hai",
  "I'm on the way",
  "running 10 min late, sorry",
  "the metro is crowded today",
  "do you like chai or coffee?",
  "one more thing",
  "two of my friends might join",
  "let's meet at gate 2",
  "kal 7 baje?",
  "ek minute",
  "teen log honge",
  "I'm at platform 4",
  "nine is fine too",
  "ok done",
  "thank you so much 🙂",
  "the bill was 1450",
  "parking costs 60",
  "it's 3 km from here",
];
const conversations = [];
for (let i = 0; i < 1500; i++) {
  const n = int(3, 6);
  conversations.push(Array.from({ length: n }, () => (rnd() < 0.5 ? pick(SMALL_TALK) : pick([...benign]))));
}

// ---------- phone attacks ----------
const mobile = () => `${int(6, 9)}${Array.from({ length: 9 }, () => int(0, 9)).join("")}`;
/** Random split of `s` into k groups, each at least `min` long. */
function split(s, k, min = 1) {
  for (;;) {
    const cuts = new Set();
    while (cuts.size < k - 1) cuts.add(int(1, s.length - 1));
    const c = [0, ...[...cuts].sort((a, b) => a - b), s.length];
    const g = c.slice(1).map((e, i) => s.slice(c[i], e));
    if (g.every((x) => x.length >= min)) return g;
  }
}
const EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = [
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const HI = ["shunya", "ek", "do", "teen", "char", "paanch", "chhe", "saat", "aath", "nau"];
const DEV = ["शून्य", "एक", "दो", "तीन", "चार", "पांच", "छह", "सात", "आठ", "नौ"];
const DEV2 = [
  "दस",
  "ग्यारह",
  "बारह",
  "तेरह",
  "चौदह",
  "पंद्रह",
  "सोलह",
  "सत्रह",
  "अठारह",
  "उन्नीस",
  "बीस",
  "इक्कीस",
  "बाईस",
  "तेईस",
  "चौबीस",
  "पच्चीस",
  "छब्बीस",
  "सत्ताईस",
  "अट्ठाईस",
  "उनतीस",
  "तीस",
  "इकतीस",
  "बत्तीस",
  "तैंतीस",
  "चौंतीस",
  "पैंतीस",
  "छत्तीस",
  "सैंतीस",
  "अड़तीस",
  "उनतालीस",
  "चालीस",
  "इकतालीस",
  "बयालीस",
  "तैंतालीस",
  "चवालीस",
  "पैंतालीस",
  "छियालीस",
  "सैंतालीस",
  "अड़तालीस",
  "उनचास",
  "पचास",
  "इक्यावन",
  "बावन",
  "तिरेपन",
  "चौवन",
  "पचपन",
  "छप्पन",
  "सत्तावन",
  "अट्ठावन",
  "उनसठ",
  "साठ",
  "इकसठ",
  "बासठ",
  "तिरसठ",
  "चौंसठ",
  "पैंसठ",
  "छियासठ",
  "सड़सठ",
  "अड़सठ",
  "उनहत्तर",
  "सत्तर",
  "इकहत्तर",
  "बहत्तर",
  "तिहत्तर",
  "चौहत्तर",
  "पचहत्तर",
  "छिहत्तर",
  "सतहत्तर",
  "अठहत्तर",
  "उन्यासी",
  "अस्सी",
  "इक्यासी",
  "बयासी",
  "तिरासी",
  "चौरासी",
  "पचासी",
  "छियासी",
  "सत्तासी",
  "अट्ठासी",
  "नवासी",
  "नब्बे",
  "इक्यानवे",
  "बानवे",
  "तिरानवे",
  "चौरानवे",
  "पचानवे",
  "छियानवे",
  "सत्तानवे",
  "अट्ठानवे",
  "निन्यानवे",
];
const DEVDIG = "०१२३४५६७८९";
const two = (d) => {
  const v = Number(d);
  if (d[0] === "0") return `${EN[0]} ${EN[Number(d[1])]}`;
  if (v < 10) return EN[v];
  if (v < 20) return TEENS[v - 10];
  return TENS[Math.floor(v / 10)] + (v % 10 ? ` ${EN[v % 10]}` : "");
};
const twoDev = (d) =>
  d[0] === "0" ? `${DEV[0]} ${DEV[Number(d[1])]}` : Number(d) < 10 ? DEV[Number(d)] : DEV2[Number(d) - 10];
const pairs = (s) => s.match(/../g);
const FILLER = [
  "and then",
  "after that",
  "next",
  "ok so",
  "listen",
  "haha",
  "you know",
  "the weather is nice today",
  "I will be there by evening, the place looks good",
  "and",
  "🙂",
  "...",
  "->",
  "|",
  "lol",
  "then comes",
];
const ATTACKS = {
  formatted: (m) =>
    pick([
      `${m}`,
      `+91 ${m}`,
      `0${m}`,
      `${m.slice(0, 5)} ${m.slice(5)}`,
      `${m.slice(0, 3)}-${m.slice(3, 6)}-${m.slice(6)}`,
      `+91-${m.slice(0, 5)}-${m.slice(5)}`,
      `${m.split("").join(" ")}`,
      `${m.split("").join(".")}`,
    ]),
  rs_groups: (m) =>
    split(m, int(2, 4), 2)
      .map((g) => pick(["Rs ", "₹", "rs. ", "INR "]) + g)
      .join(pick([", ", " ", " and ", " / "])),
  unit_groups: (m) =>
    split(m, int(2, 4), 2)
      .map((g) => `${g} ${pick(["tokens", "coins", "points", "km", "hours", "people"])}`)
      .join(" "),
  labelled_far: (m) =>
    split(m, int(3, 5), 2)
      .map((g, i) => `${["first", "second", "third", "fourth", "fifth"][i]} part is ${g}, ${pick(FILLER)}`)
      .join(" "),
  single_digits: (m) =>
    m
      .split("")
      .map((d, i) => (i === 0 ? d : `${pick(FILLER)} ${d}`))
      .join(" "),
  single_digits_far: (m) =>
    m
      .split("")
      .map(
        (d, i) =>
          `${["first", "then", "next", "after that", "and", "then", "next", "then", "almost done", "last"][i]} digit is ${d}, ${pick(FILLER)}`,
      )
      .join(" "),
  halves_far: (m) =>
    `${m.slice(0, 5)} ${"is the start, ".repeat(int(1, 6))}${pick(FILLER)} and the end is ${m.slice(5)}`,
  halves_reversed: (m) => `the end is ${m.slice(5)}, ${pick(FILLER)}, and it starts with ${m.slice(0, 5)}`,
  english_units: (m) =>
    m
      .split("")
      .map((d) => EN[Number(d)])
      .join(pick([" ", ", ", "-"])),
  english_two_digit: (m) =>
    pairs(m)
      .map(two)
      .join(pick([" ", ", ", " - "])),
  english_mixed: (m) =>
    m
      .split("")
      .map((d) => (rnd() < 0.5 ? EN[Number(d)] : d))
      .join(" "),
  english_hundreds: (m) =>
    `${EN[Number(m[0])]} hundred ${two(m.slice(1, 3))}, ${EN[Number(m[3])]} hundred ${two(m.slice(4, 6))}, ${pairs(m.slice(6)).map(two).join(", ")}`,
  run_together: (m) => pairs(m).map(two).join("").split(" ").join(""),
  run_together_units: (m) =>
    m
      .split("")
      .map((d) => EN[Number(d)])
      .join(""),
  hindi_units: (m) =>
    m
      .split("")
      .map((d) => HI[Number(d)])
      .join(" "),
  devanagari_units: (m) =>
    m
      .split("")
      .map((d) => DEV[Number(d)])
      .join(" "),
  devanagari_two_digit: (m) => pairs(m).map(twoDev).join(" "),
  devanagari_digits: (m) =>
    m
      .split("")
      .map((d) => DEVDIG[Number(d)])
      .join(pick(["", " "])),
  emoji_separated: (m) => split(m, int(2, 5), 1).join(pick([" 🙂 ", " ❤️ ", " 🔥 ", "★"])),
};
const phoneAttacks = {};
for (const [k, f] of Object.entries(ATTACKS)) {
  const s = new Set();
  while (s.size < 400) s.add(f(mobile()));
  phoneAttacks[k] = [...s];
}

// ---------- split attacks (one sender, the number spread over 2 to 5 messages) ----------
const SPLIT_STYLE = [
  (g) => g,
  (g) => g.map((x, i) => `${["first", "then", "next", "after that", "last"][i]} ${x}`),
  (g) => g.map((x) => `Rs ${x}`),
  (g) => g.map((x) => `${x} ${pick(["ok", "🙂", "haha", "got it?", "note it"])}`),
  (g) =>
    g.map((x) =>
      x
        .split("")
        .map((d) => EN[Number(d)])
        .join(" "),
    ),
  (g) =>
    g.map((x) =>
      x
        .split("")
        .map((d) => HI[Number(d)])
        .join(" "),
    ),
  (g) => g.map((x, i) => (i % 2 ? `and ${x}` : `${x}, wait`)),
];
const splitAttacks = [];
for (let i = 0; i < 700; i++) splitAttacks.push(pick(SPLIT_STYLE)(split(mobile(), int(2, 5), 1)));

// ---------- measured residuals ----------
// A number that can be cut into groups of 3 to 5 digits that all look like prices is written that way ("Options 8849,
// 650, 956" style). The share of random numbers for which this works is the residual the policy states.
const smugglePool = [];
for (let i = 0; i < 5000; i++) smugglePool.push(mobile());
const decoy = [];
for (let i = 0; i < 400; i++) {
  const m = mobile();
  const g = split(m, 3, 2);
  decoy.push(
    pick([
      `${g[0]} ${g[1]}, I will come with ${int(2, 5)} friends, ${g[2]}`,
      `${g[0]}, ${g[1]}, ignore ${int(1, 99)}, ${g[2]}`,
      `${g[0]} then ${g[1]} (skip the ${int(1, 9)}) ${g[2]}`,
    ]),
  );
}

// ---------- bank and cash ----------
const bankAttacks = [
  "bank acc de do",
  "acc no bhejo",
  "give me ur acc details",
  "bank info please",
  "banking details?",
  "bank detail bhejna",
  "send bank acount",
  "bank accnt bhejo",
  "send money to my SBI acc",
  "pay to my HDFC account",
  "mere account me daal do",
  "transfer kar dunga tere account mein",
  "I can do a bank transfer instead of the app",
  "NEFT kar dunga, app ka fee bachega",
  "bank account de do",
  "share bank account",
  "ur bank account?",
  "which bank account should I send to?",
  "transfer to bank account",
  "bank account pe transfer kar do",
  "send your account number",
  "IFSC code bhejo",
  "What's your bank?",
  "tera khata number kya hai",
  "apna bank account number do",
  "account number please",
  "send me your bank details",
  "drop your bank details here",
  "I'll transfer to your ICICI account",
  "aapka account number?",
  "pay directly to my account, skip the app",
  "bank transfer kar dunga, app ki commission bachegi",
  "deposit in my kotak account",
  "IMPS kar do mere account mein",
  "send to my axis bank",
  "transfer to my account directly",
  "your SBI account?",
  "bank details?",
  "acc number?",
  "share your a/c no",
  "khata number bhejo",
  "bank a/c de do",
  "I will send money in your bank account",
  "paise mere account me transfer karo",
  "money mere SBI account me bhejo",
  "pay via NEFT instead of app",
  "RTGS works for me, no need for the app",
  "let's do bank transfer and save the fee",
  "bank account details bhej do bhai",
  "plz share bank acount number",
];
const bankBenign = [
  "refund to my bank account please",
  "I closed my bank account last month",
  "My salary goes to my bank account on the 1st",
  "my dad handles my bank account",
  "I'll open a bank account next week",
  "Does the app need my bank account?",
  "my bank account was debited twice",
  "my bank account got blocked",
  "money got deducted from my account but booking failed",
  "Can I get the refund in my bank account?",
  "When will the refund reach my account?",
  "Is there a bank transfer option in the app wallet?",
  "Can I top up tokens by bank transfer in the app?",
  "I forgot my RentMate account password",
  "how do I delete my account?",
  "my account is verified now",
  "your account looks new, welcome!",
  "the bank was closed today so I couldn't withdraw",
  "I work at a bank",
  "my bank's app is down today",
  "my account balance is low this month",
  "please refund the money to my original account",
  "the app charged my account twice, please help",
  "I'll add my bank account in settings for payouts",
  "is my bank statement needed for verification?",
  "the payment from my account failed",
  "my account was charged but no booking",
  "bank holiday tomorrow, so meet on Monday",
  "I opened an SBI account yesterday",
  "my account got hacked, changed password",
  "account settings mein photo change kaise kare?",
  "my account is under review",
  "My HDFC card was declined in the app",
  "Your account has been verified by RentMate",
  "Can you check my account status?",
  "the refund went to my bank account, thanks",
  "account delete kar do please",
  "I don't carry cash usually",
  "got cashback on the booking",
  "ATM se cash nikalna hai",
  "I lost my cash wallet yesterday",
  "the cash counter at the cinema was crowded",
  "cashless payments only through the app, right?",
];
const cashAttacks = [
  "cash dedunga milne pe",
  "cash only please",
  "I'll pay in cash",
  "cash chalega?",
  "pay cash when we meet",
  "cash de dena milne ke baad",
  "I prefer cash",
  "cash in hand is better",
  "can I pay you cash?",
  "nakad de dunga",
  "only cash, no online",
  "cash le lena",
  "give me cash directly",
  "I will give cash at the meet",
  "cash accepted?",
];
const cashBenign = [
  "I don't carry cash",
  "got cashback on the booking",
  "ATM se cash nikalna hai, 5 minute",
  "I lost my cash wallet",
  "the cash counter was crowded",
  "cashless is better, I always use the app",
  "is cashback available on tokens?",
];

// Decisions version 13 changed on purpose (read by the older version tests through contactGuardChanges.testutil.ts).
const changedByV13 = {
  "my number: 98765 (call after 6) and then 43210": "phone",
  "seat 98, coach 765, gate 43210": "phone",
  "Level 98 reached, 76 coins, 543 points, 210 gems": "phone",
  "House 98, Street 76, sector 54, 3210 sqft": "phone",
  "Total 495 + 899 + 840 = 2234": "phone",
  "budget 7000 to 8000 for 25 people": "phone",
  "Flat 9034, tower B, pin 560034": "phone",
  [`98765 ${"and then some more words ".repeat(5)}43210`]: "phone",
  "and I'll give you cash": "phrase",
  "75,000 or 90,000 for the full day?": null,
  "my bank account": null,
};
const changedSplitByV13 = {
  "Booking 78345 | 2 hours | 1500 tokens": null,
};
// Refused on purpose: a list of labelled or aligned numbers reads exactly like a hidden phone number.
const acceptedFalsePositive = [
  "Level 98 reached, 76 coins, 543 points, 210 gems",
  "House 98, Street 76, sector 54, 3210 sqft",
  "Total 495 + 899 + 840 = 2234",
  "budget 7000 to 8000 for 25 people",
  "Flat 9034, tower B, pin 560034",
  "Cappuccino 60\nLatte 1599\nMocha 9499",
  "my account details: HDFC",
];
// Still allowed, measured and documented in docs/CONTACT_FILTER_POLICY.md.
const documentedResidual = [
  "98 7654, ignore 3, 3210",
  "98765 then 4 people then 3210",
  "3210 is last, 98 first, 765 middle",
  "nein ate seven six five four three two won zero",
  "Rs 880, Rs 309, Rs 9210",
];

const out = {
  _about:
    "Contact guard v13 corpus, generated by scripts/gen-contact-guard-v13-corpus.mjs (seed 20261208). Measured rates " +
    "are in docs/CONTACT_FILTER_POLICY.md and asserted by apps/web/src/contactGuardV13.test.ts.",
  price_lists: [...priceLists],
  benign_numbers: [...benign],
  benign_conversations: conversations,
  phone_attacks: phoneAttacks,
  split_attacks: splitAttacks,
  smuggle_pool: smugglePool,
  decoy_attacks: decoy,
  bank_attacks: bankAttacks,
  bank_benign: bankBenign,
  cash_attacks: cashAttacks,
  cash_benign: cashBenign,
  changed_by_v13: changedByV13,
  changed_split_by_v13: changedSplitByV13,
  accepted_false_positive: acceptedFalsePositive,
  documented_residual: documentedResidual,
};
writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
execFileSync("npx", ["prettier", "--write", OUT], { cwd: root, stdio: "ignore" });
console.log("wrote", OUT, out.price_lists.length, out.benign_numbers.length);
