// Medication safety cards. Only drug codes and names are sent to RxNav and openFDA, never patient details.
var RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
var TOPICS = [
  ["Alcohol", /\balcohol(ic)?\b/i],
  ["Food and drink", /\b(grapefruit|dairy|with food|without food|with meals?|empty stomach)\b/i],
  ["Drowsiness and driving", /\b(drows\w*|driving|operat\w+ machinery)\b/i],
  ["Sun sensitivity", /\b(sunlight|photosensitiv\w*|sun exposure)\b/i]
];
var FIELDS = ["boxed_warning", "warnings_and_cautions", "warnings", "precautions", "drug_interactions",
  "information_for_patients", "dosage_and_administration", "when_using", "ask_doctor_or_pharmacist"];

function el(tag, text, parent) {
  var node = document.createElement(tag);
  if (text) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}
async function getJson(url) {
  var res = await fetch(url);
  if (res.status === 404) return null; // openFDA: no match
  if (!res.ok) throw new Error("lookup failed");
  return res.json();
}
function doseText(request) {
  var list = request.dosageInstruction || [];
  return list.map(function (d) {
    if (d.text) return d.text;
    var parts = [];
    var q = ((d.doseAndRate || [])[0] || {}).doseQuantity;
    parts.push(q && q.value != null ? q.value + " " + (q.unit || "") : "dose not recorded");
    var r = d.timing && d.timing.repeat;
    parts.push(r && r.frequency && r.period
      ? r.frequency + " time(s) every " + r.period + " " + r.periodUnit
      : d.asNeededBoolean ? "as needed" : "frequency not recorded");
    return parts.join(", ");
  }).join("; ") || "Dose and frequency not recorded";
}
async function lookUp(med) {
  var coding = ((med.concept && med.concept.coding) || []).find(function (c) { return c.system === RXNORM; });
  if (!coding) return;
  med.code = coding.code;
  var related = await getJson("https://rxnav.nlm.nih.gov/REST/rxcui/" + encodeURIComponent(med.code) + "/related.json?tty=IN");
  var groups = (related && related.relatedGroup.conceptGroup) || [];
  med.ingredients = groups.flatMap(function (g) { return g.conceptProperties || []; }).map(function (p) { return p.name; });
  var base = "https://api.fda.gov/drug/label.json?limit=1&search=";
  var found = await getJson(base + encodeURIComponent('openfda.rxcui:"' + med.code + '"'));
  if (!found && med.ingredients.length === 1) {
    found = await getJson(base + encodeURIComponent('openfda.generic_name.exact:"' + med.ingredients[0].toUpperCase() + '"'));
  }
  med.label = found && found.results[0];
}
function sentences(label, fields) {
  return fields.flatMap(function (f) { return label[f] || []; }).join(" ").split(/(?<=[.!?])\s+/);
}
function quote(box, heading, text) {
  var details = el("details", "", box);
  el("summary", heading, details);
  el("p", "FDA label says: “" + (text.length > 400 ? text.slice(0, 400) + "…" : text) + "”", details);
}
function drawCard(box, med, others) {
  box.textContent = "";
  el("h3", med.name, box);
  el("p", med.dose, box);
  if (med.failed) return el("p", "Warnings could not be loaded. Ask your pharmacist.", box);
  if (!med.label) return el("p", "Warnings not checked: no matching FDA label. Ask your pharmacist.", box);
  if (med.label.boxed_warning) quote(box, "Boxed warning (most serious)", med.label.boxed_warning.join(" "));
  var all = sentences(med.label, FIELDS);
  TOPICS.forEach(function (topic) {
    var hit = all.find(function (s) { return topic[1].test(s); });
    if (hit) quote(box, topic[0] + " mentioned", hit);
  });
  var interactions = sentences(med.label, ["drug_interactions", "ask_doctor_or_pharmacist"]);
  others.forEach(function (other) {
    (other.ingredients || []).forEach(function (name) {
      if ((med.ingredients || []).includes(name)) return;
      var safe = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      var hit = interactions.find(function (s) { return new RegExp("\\b" + safe + "\\b", "i").test(s); });
      if (hit) quote(box, "Mentions " + name + ", which is also on your list", hit);
    });
  });
  var link = el("a", "Read plain-language information (MedlinePlus)", el("p", "", box));
  link.href = "https://connect.medlineplus.gov/application?mainSearchCriteria.v.cs=2.16.840.1.113883.6.88&mainSearchCriteria.v.c=" + encodeURIComponent(med.code);
}
async function showMedicationSafety(client, requests) {
  var area = document.getElementById("safety");
  area.textContent = "";
  if (!requests) return el("p", "Your medications could not be loaded. This does not mean you take none.", area);
  var active = requests.filter(function (r) { return r.status === "active"; });
  if (!active.length) return el("p", "No active prescriptions were returned. Your record may be incomplete.", area);
  var meds = await Promise.all(active.map(async function (request) {
    var med = { dose: doseText(request), concept: request.medicationCodeableConcept, box: el("article", "Checking…", area) };
    try {
      var ref = request.medicationReference;
      if (!med.concept && ref && ref.reference) med.concept = (await client.request(ref.reference)).code;
      med.name = codeText(med.concept) || (ref && ref.display) || "Unnamed medication";
      await lookUp(med);
    } catch (e) {
      med.name = med.name || codeText(med.concept) || "Unnamed medication";
      med.failed = true;
    }
    return med;
  }));
  meds.forEach(function (med) {
    drawCard(med.box, med, meds.filter(function (m) { return m !== med; }));
  });
}
