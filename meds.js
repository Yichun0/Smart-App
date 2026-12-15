// Only drug codes and names are sent to RxNav and openFDA, never patient details.
var RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
var SERIOUS = /\b(fatal\w*|death|life[- ]threatening|anaphyla\w*|allergy alert|respiratory depression)\b/i;
var FOOD = [
  ["Alcohol", /\balcohol(ic)?\b/i],
  ["Food and drink", /\b(grapefruit|dairy|caffeine)\b/i],
  ["Driving and alertness", /\b(drows\w*|driv(e|ing)|machinery)\b/i],
  ["Pregnancy and breastfeeding", /\b(pregnan\w*|breast-?feed\w*)\b/i],
  ["Sunlight", /\b(sunlight|photosensitiv\w*|sun exposure)\b/i]
];
var HOW = /\b(swallow|chew|crush|dissolv\w*|dilut\w*|shake|measur\w+ (device|cup|syringe)|full glass|with water|with food|without food|with meals?|with milk|after (a )?meals?|before (a )?meals?|empty stomach|by mouth|orally)\b/i;
var TABS = {
  "How to take": { fields: ["dosage_and_administration", "information_for_patients", "directions"], match: HOW },
  "Warnings": { fields: ["boxed_warning", "contraindications", "warnings", "warnings_and_cautions", "do_not_use", "stop_use"],
    match: /\b(risk|do not|contraindicated|stop use|seizures?|allerg\w*|bleeding|overdose|seek|ask a doctor)\b/i },
  "Food and lifestyle": { fields: ["boxed_warning", "warnings", "warnings_and_cautions", "precautions", "drug_interactions", "information_for_patients", "when_using", "pregnancy_or_breast_feeding", "pregnancy"] },
  "Drug interactions": { fields: ["drug_interactions", "ask_doctor_or_pharmacist", "ask_doctor"],
    match: /\b(avoid|do not|increase\w*|decrease\w*|risk|taking|concomitant\w*)\b/i },
  "Side effects": { fields: ["adverse_reactions", "stop_use", "when_using"],
    match: /\b(most common|side effects?|nausea|vomiting|dizz\w*|constipation|rash|headache|sedation|stomach)\b/i }
};
function el(tag, text, parent) {
  var node = document.createElement(tag);
  if (text) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}
async function getJson(url) {
  var res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("lookup failed");
  return res.json();
}
function doseText(request) {
  return (request.dosageInstruction || []).map(function (d) {
    if (d.text) return d.text;
    var q = ((d.doseAndRate || [])[0] || {}).doseQuantity;
    var r = d.timing && d.timing.repeat;
    return (q && q.value != null ? q.value + " " + (q.unit || "") : "dose not recorded") + ", " +
      (r && r.frequency && r.period ? r.frequency + " time(s) every " + r.period + " " + r.periodUnit
        : d.asNeededBoolean ? "as needed" : "frequency not recorded");
  }).join("; ") || "Dose and frequency not recorded";
}
async function lookUp(med) {
  var coding = ((med.concept && med.concept.coding) || []).find(function (c) { return c.system === RXNORM; });
  if (!coding) return;
  med.code = coding.code;
  var related = await getJson("https://rxnav.nlm.nih.gov/REST/rxcui/" + encodeURIComponent(med.code) + "/related.json?tty=IN");
  med.ingredients = ((related && related.relatedGroup.conceptGroup) || [])
    .flatMap(function (g) { return g.conceptProperties || []; }).map(function (p) { return p.name; });
  var base = "https://api.fda.gov/drug/label.json?limit=1&search=";
  var found = await getJson(base + encodeURIComponent('openfda.rxcui:"' + med.code + '"'));
  if (!found && med.ingredients.length === 1) {
    found = await getJson(base + encodeURIComponent('openfda.generic_name.exact:"' + med.ingredients[0].toUpperCase() + '"'));
  }
  med.label = found && found.results[0];
}
function words(text) {
  return new Set(text.toLowerCase().match(/[a-z]+/g) || []);
}
function similar(a, b) {
  var x = words(a), y = words(b);
  var shared = Array.from(x).filter(function (w) { return y.has(w); }).length;
  return shared / Math.max(1, Math.min(x.size, y.size)) > 0.8;
}
// Splits label sections into sentences, removes section numbers and near-repeats.
function sentences(label, fields) {
  var all = fields.flatMap(function (f) { return (label && label[f]) || []; }).join(" ")
    .replace(/\[\s*see [^\]]*\]|\(\s*\d+(\.\d+)?(\s*,\s*\d+(\.\d+)?)*\s*\)/gi, "")
    .split(/(?<=[.!?])\s+|\s*[•■▪]\s*|\s+(?=(?:Uses?|Purpose|Directions|do not take|the smallest|adults and children|children under|if pain|if stomach)\b)/)
    .map(function (t) { return t.replace(/^[\d.\s]+/, "").trim(); })
    .filter(function (t) { return t.length > 15; });
  return all.reduce(function (kept, t) {
    if (!kept.some(function (k) { return similar(k, t); })) kept.push(t);
    return kept;
  }, []);
}
function hasWord(text, word) {
  return new RegExp("\\b" + word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(text);
}
function alertsFor(med, meds, allergies) {
  var out = [];
  (allergies || []).forEach(function (a) {
    var allergy = codeText(a.code);
    if ((med.ingredients || []).some(function (i) { return hasWord(allergy, i); }))
      out.push(["Possible allergy", "Your record lists " + allergy + ". Contact your pharmacist or doctor before taking this."]);
  });
  if (med.label && med.label.boxed_warning)
    out.push(["Boxed warning, the FDA’s most serious", sentences(med.label, ["boxed_warning"]).find(function (t) { return SERIOUS.test(t); }) || sentences(med.label, ["boxed_warning"])[0] || "See the full label."]);
  var serious = sentences(med.label, ["warnings", "warnings_and_cautions"]).filter(function (s) { return SERIOUS.test(s) && !out.some(function (a) { return similar(a[1], s); }); });
  if (serious.length) out.push(["Serious risk", serious[0]]);
  var text = sentences(med.label, TABS["Drug interactions"].fields);
  meds.filter(function (m) { return m !== med && m.status === "active"; }).forEach(function (other) {
    (other.ingredients || []).forEach(function (name) {
      var hit = !(med.ingredients || []).includes(name) && text.find(function (s) { return hasWord(s, name); });
      if (hit) out.push(["Check with your pharmacist: label mentions " + name, hit]);
    });
  });
  return out;
}
function drawAlert(parent, title, text) {
  var box = el("div", "", parent);
  box.className = "alert";
  el("strong", title, box);
  if (text.length <= 220) return el("div", text, box);
  var details = el("details", "", box);
  el("summary", text.slice(0, 160).replace(/\s+\S*$/, "") + "… Read more", details);
  el("div", text, details);
}
// Shows a few points; the rest stay one tap away so nothing is lost.
function drawPoints(panel, items, limit) {
  var list = el("ul", "", panel);
  items.slice(0, limit).forEach(function (t) { el("li", t, list); });
  if (items.length <= limit) return;
  var details = el("details", "", panel);
  el("summary", "Show " + (items.length - limit) + " more", details);
  var rest = el("ul", "", details);
  items.slice(limit).forEach(function (t) { el("li", t, rest); });
}
// Instructions belong to "How to take" only.
function isHowTo(t) {
  return HOW.test(t) || /^(Directions|adults and children|children under|the smallest|do not take more)/i.test(t);
}
// The complete, unfiltered label wording for this tab.
function drawFull(panel, label, name) {
  var fields = name === "How to take" ? ["indications_and_usage", "purpose", "dosage_and_administration", "information_for_patients"] : TABS[name].fields;
  var details = el("details", "", panel);
  el("summary", "Read the full label text", details);
  var seen = [];
  fields.forEach(function (f) {
    var text = ((label && label[f]) || []).join(" ");
    if (!text || seen.includes(text)) return;
    seen.push(text);
    el("h3", f.replace(/_/g, " "), details);
    el("p", text, details);
  });
}
function drawTab(panel, label, name, shown) {
  panel.textContent = "";
  drawShort(panel, label, name, shown);
  drawFull(panel, label, name);
}
function drawShort(panel, label, name, shown) {
  if (name === "How to take") {
    var uses = sentences(label, ["purpose", "indications_and_usage"]).filter(function (t) { return !/\b(risk|death|addiction)\b/i.test(t); });
    if (uses.length) {
      el("h3", "What it is for", panel);
      drawPoints(panel, uses, 2);
      el("h3", "Directions", panel);
    }
  }
  var all = sentences(label, TABS[name].fields).filter(function (t) {
    return !shown.some(function (a) { return similar(a, t); });
  });
  if (name === "Food and lifestyle") {
    var any = false;
    FOOD.forEach(function (topic) {
      var hits = all.filter(function (t) { return topic[1].test(t) && !isHowTo(t) && !/^(Uses?|Purpose)\b/i.test(t); });
      if (!hits.length) return;
      any = true;
      el("h3", topic[0], panel);
      drawPoints(panel, hits, 1);
    });
    if (!any) el("p", "No food or lifestyle wording found. This does not mean there is no risk.", panel);
    return;
  }
  var found = all.filter(function (t) {
    if (name === "How to take" ? !isHowTo(t) : !TABS[name].match.test(t)) return false;
    // Keep risk statements out of the instructions tab.
    return name !== "How to take" || !/\b(risk|death|fatal|overdose|abuse|addiction|alcohol)\b/i.test(t);
  });
  if (found.length) return drawPoints(panel, found, 3);
  el("p", name === "How to take"
    ? "The label gives no simple instructions here. Follow your prescription and ask your pharmacist."
    : "Nothing more found for this section. Check the alerts above and the full label.", panel);
}
function drawSheet(med, meds, allergies) {
  var sheet = document.getElementById("sheet");
  sheet.textContent = "";
  el("h2", med.name, sheet);
  el("p", "Status: " + med.status + (med.status === "active" ? "" : ". Do not restart it without asking your doctor."), sheet);
  el("p", "Your prescription: " + med.dose, sheet);
  alertsFor(med, meds, allergies).forEach(function (a) { drawAlert(sheet, a[0], a[1]); });
  if (!med.label) {
    el("p", med.failed ? "Warnings could not be loaded. Ask your pharmacist." : "No matching FDA label, so warnings were not checked. Ask your pharmacist.", sheet);
    return;
  }
  var bar = el("div", "", sheet);
  bar.setAttribute("role", "tablist");
  var panel = el("div", "", sheet);
  panel.setAttribute("role", "tabpanel");
  Object.keys(TABS).forEach(function (name, index) {
    var button = el("button", name, bar);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.onclick = function () {
      bar.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-selected", b === button); });
      drawTab(panel, med.label, name, alertsFor(med, meds, allergies).map(function (a) { return a[1]; }));
    };
    if (!index) button.onclick();
  });
  var more = el("p", "", sheet);
  var dailymed = el("a", "Full FDA label", more);
  dailymed.href = "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=" + encodeURIComponent(med.label.set_id);
  more.append(" | ");
  var plain = el("a", "Plain-language guide (MedlinePlus)", more);
  plain.href = "https://connect.medlineplus.gov/application?mainSearchCriteria.v.cs=2.16.840.1.113883.6.88&mainSearchCriteria.v.c=" + encodeURIComponent(med.code);
}
async function showMedicines(client, requests, allergies) {
  var sheet = document.getElementById("sheet");
  document.getElementById("allergies").textContent = !allergies ? "Allergies could not be loaded."
    : allergies.length ? "Recorded allergies: " + allergies.map(function (a) { return codeText(a.code); }).join(", ")
    : "No allergy records returned. This does not confirm you have no allergies.";
  if (!requests) return sheet.textContent = "Your medicines could not be loaded. This does not mean you take none.";
  if (!requests.length) return sheet.textContent = "No medicine records were returned. Your record may be incomplete.";
  var meds = await Promise.all(requests.map(async function (request) {
    var med = { status: request.status, dose: doseText(request), concept: request.medicationCodeableConcept };
    var ref = request.medicationReference;
    try {
      if (!med.concept && ref && ref.reference) med.concept = (await client.request(ref.reference)).code;
      med.name = codeText(med.concept) || (ref && ref.display) || "Unnamed medicine";
      await lookUp(med);
    } catch (e) {
      med.name = med.name || codeText(med.concept) || "Unnamed medicine";
      med.failed = true;
    }
    return med;
  }));
  meds.sort(function (a, b) { return (b.status === "active") - (a.status === "active"); });
  var urgent = document.getElementById("urgent");
  meds.filter(function (m) { return m.status === "active"; }).forEach(function (m) {
    var titles = alertsFor(m, meds, allergies).map(function (a) { return a[0]; });
    if (m.failed || !m.label) titles.push("Warnings not checked");
    if (titles.length) drawAlert(urgent, m.name, titles.join("; "));
  });
  if (!meds.some(function (m) { return m.status === "active"; })) el("p", "No active prescriptions returned. Past medicines are listed below.", urgent);
  var list = document.getElementById("list");
  meds.forEach(function (med, index) {
    var button = el("button", med.name + " (" + med.status + ")", list);
    button.type = "button";
    button.onclick = function () {
      list.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b === button); });
      drawSheet(med, meds, allergies);
    };
    if (!index) button.onclick();
  });
}
