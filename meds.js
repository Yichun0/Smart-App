// Only drug codes and names are sent to RxNav and openFDA, never patient details.
var RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
var SERIOUS = /\b(fatal\w*|death|life[- ]threatening|anaphyla\w*|allergy alert|respiratory depression)\b/i;
var TABS = {
  "How to take": { fields: ["indications_and_usage", "purpose", "dosage_and_administration", "information_for_patients"] },
  "Warnings": { fields: ["boxed_warning", "contraindications", "warnings_and_cautions", "warnings", "stop_use", "do_not_use"] },
  "Food and lifestyle": { fields: ["warnings", "warnings_and_cautions", "precautions", "drug_interactions", "information_for_patients", "dosage_and_administration", "when_using"],
    match: /\b(alcohol\w*|grapefruit|dairy|with food|without food|with meals?|empty stomach|drows\w*|driving|machinery|sunlight|photosensitiv\w*|pregnan\w*|breast-?feed\w*)\b/i },
  "Drug interactions": { fields: ["drug_interactions", "ask_doctor_or_pharmacist", "ask_doctor"] },
  "Side effects": { fields: ["adverse_reactions", "stop_use"] }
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
function sentences(label, fields) {
  return Array.from(new Set(fields.flatMap(function (f) { return (label && label[f]) || []; })
    .join(" ").split(/(?<=[.!?])\s+|\s*•\s*/).filter(Boolean)));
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
    out.push(["Boxed warning, the FDA’s most serious", sentences(med.label, ["boxed_warning"]).slice(0, 3).join(" ")]);
  var serious = sentences(med.label, ["warnings", "warnings_and_cautions"]).filter(function (s) { return SERIOUS.test(s); });
  if (serious.length) out.push(["Serious risk", serious.slice(0, 2).join(" ")]);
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
  el("div", text.length > 500 ? text.slice(0, 500) + "… (see Warnings tab)" : text, box);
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
      panel.textContent = "";
      var tab = TABS[name];
      var found = sentences(med.label, tab.fields).filter(function (s) { return !tab.match || tab.match.test(s); });
      if (!found.length) el("p", "Nothing found in this label for this section. This does not mean there is no risk.", panel);
      var list = el("ul", "", panel);
      found.slice(0, 8).forEach(function (s) { el("li", s.length > 400 ? s.slice(0, 400) + "…" : s, list); });
      if (found.length > 8) el("p", "Only the first part is shown. Open the full label for the rest.", panel);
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
