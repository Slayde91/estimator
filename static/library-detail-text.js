(function (root) {
  "use strict";

  // Presentation only: the original source text remains in the library record.
  const sourcePage = /^source pages?\s+\d+(?:\s*(?:,|&|and|[-–—])\s*\d+)*[.:]?$/i;
  const cleanLine = line => line.replace(/[\t\u00a0 ]+/g, " ").trim()
    // Repair the verified missing sentence space in this imported instruction;
    // do not apply punctuation substitutions to arbitrary identifiers or URLs.
    .replace(/\bapproved Max size\.Cut ryanbatt 502 board\b/g, "approved Max size. Cut ryanbatt 502 board");
  const join = (left, right) => left ? `${left}${/[A-Za-z0-9]-$/.test(left) && /^[a-z]/.test(right) || /^[.,;!?]/.test(right) ? "" : " "}${right}` : right;
  const heading = line => /^[A-Za-z][A-Za-z /-]{0,60}:$/.test(line) || /^OR$/.test(line);
  const longHeading = line => line.length > 61 && /^[A-Za-z][^.!?]*:$/.test(line);
  const endsInConnector = text => /(?:\b(?:of|the|and|or|with|using|in|to|on|at|by|from|for|as|a|an|into|either|each)|[×,])$/i.test(text);
  const referenceNumber = "\\d+(?:\\s*[A-Za-z]\\b)?(?:\\s*(?:[-\u2013\u2014/,;&]|\\band\\b|\\bor\\b|\\bto\\b)\\s*\\d+(?:\\s*[A-Za-z]\\b)?)*";
  const sourceLocator = new RegExp("\\b(?:(?:see|refer\\s+to|as\\s+per)\\s+)?(?:tables?|items?|figures?|figs?\\.?)\\s+" + referenceNumber, "gi");
  const generatedTable = new RegExp("^\\s*(?:Service Size\\s*/\\s*Configuration|Barrier Construction)\\s+table\\s+" + referenceNumber + "\\s*[;,]?\\s*", "i");
  const pagePointer = new RegExp("\\(\\s*(?:(?:see|refer\\s+to|as\\s+per|per|p/)\\s+)?(?:source\\s+)?pages?\\s+" + referenceNumber + "\\s*\\)", "gi");
  const pageDetails = new RegExp("(?<!\\w)(?:See|Refer\\s+to)\\s+(?:source\\s+)?pages?\\s+" + referenceNumber + "\\s+for\\s+(?:further\\s+)?details\\.?", "gi");
  const sentenceStopPair = /(?<=[A-Za-z)\]])\.[ \t]+\.(?![ \t]*\.)(?=[ \t]*(?:$|[A-Za-z]))/gm;
  const diameterNumber = "(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)", diameterValue = `(${diameterNumber})[ \\t]*(?:mm)?`;
  const equalDiameters = new RegExp("^([ \\t]*)Diameter[ \\t]+range[ \\t]*\\([ \\t]*mm[ \\t]*\\)[ \\t]*:[ \\t]*" + diameterValue
    + "(?:[ \\t]*(?:[-\u2013\u2014]|to)[ \\t]*" + diameterValue + ")?[ \\t]*\\r?\\n"
    + "[ \\t]*(?:min\\.?|minimum)[ \\t]+diameter[ \\t]*\\([ \\t]*mm[ \\t]*\\)[ \\t]*:[ \\t]*" + diameterValue + "[ \\t]*\\r?\\n"
    + "[ \\t]*(?:max\\.?|maximum)[ \\t]+diameter[ \\t]*\\([ \\t]*mm[ \\t]*\\)[ \\t]*:[ \\t]*" + diameterValue + "[ \\t]*(?=\\r?$)", "gim");
  function singleDiameter(text) {
    const decimal = value => {
      let [integer, fraction = ""] = value.split(".");
      integer = integer.replace(/^0+/, "") || "0"; fraction = fraction.replace(/0+$/, "");
      return integer + (fraction ? `.${fraction}` : "");
    };
    return text.replace(equalDiameters, (match, indent, first, end, minimum, maximum) =>
      new Set([first, end || first, minimum, maximum].map(decimal)).size === 1 ? `${indent}Diameter (mm): ${first}` : match);
  }
  function withoutCrossReferences(text) {
    const cleaned = text.replace(/\(([^()]*)\)/g, (match, original) => {
      if (/^\s*(?:see|refer\s+to)\s+(?:tables?|items?|figures?|figs?\.?)\s*$/i.test(original)) return "";
      let value = original.replace(generatedTable, "");
      const locatorOnly = !value.replace(sourceLocator, "").replace(/^[\s,;:/]+|[\s,;:/]+$/g, "");
      const explicitList = /^\s*(?:see|refer\s+to|as\s+per)\s+/i.test(value);
      value = value.replace(sourceLocator, (reference, offset, body) => {
        const before = body.slice(0, offset).replace(sourceLocator, "").replace(/^[\s,;:/]+|[\s,;:/]+$/g, "");
        const explicit = /^(?:see|refer\s+to|as\s+per)\s+/i.test(reference), product = /^FRF\s+\d+(?:\.\d+)?$/i.test(before);
        const units = /^\s*(?:mm|cm|m|µm|um|kg|g|l|litres?|layers?)(?:[²³23])?(?=$|[\s,;:/).])/i.test(body.slice(offset + reference.length)) || /\d\s*[mgl]\b/i.test(reference);
        return !units && (!before && (locatorOnly || explicitList) || explicit || product) ? "" : reference;
      });
      if (value === original) return match;
      value = value.replace(/^\s*(?:see|refer\s+to|as\s+per)\s*/i, "").replace(/^[\s,;:/]+|[\s,;:/]+$/g, "");
      return !value || /^frl$/i.test(value) ? "" : `(${value})`;
    });
    return cleaned === text ? text : cleaned.replace(/[\t ]{2,}/g, " ").replace(/[\t ]+([,.;:])/g, "$1");
  }

  // Keep these ordered rules aligned with estimator/technical_display.py.
  const compactRules = [
    [/\bFIREFLY(?:TM\b|\u2122)[ \t]*/gi, ""],
    [/\b(Roc)TM\b/gi, "$1"],
    [/(?<![\w-])(?:TBA|TM)(?![\w-])[ \t]*|\u2122/gi, ""],
    [/\bFIREFLY(?=[A-Za-z])/gi, ""],
    [/\bFIREFLY\s+(?=(?:Batts?|Mastic|Penowrap|wrap|Intu[A-Za-z]+)\b)/gi, ""],
    [/\bPenowrap\b[\u00ae\u2122]?/gi, "wrap"],
    [/\bBrush Grade\b/gi, "BG"],
    [/\bincluding\b/gi, "incl."],
    [/\bapproximately\b/gi, "approx."],
    [/\bin order to\b/gi, "to"],
    [/\bin accordance with\b/gi, "per"],
    [/\bas per\b/gi, "per"],
    [/\bprior to\b/gi, "before"],
    [/\bsubsequent to\b/gi, "after"],
    [/\bin the event that\b/gi, "if"],
    [/\bprovided that\b/gi, "provided"],
    [/\bfor the purpose of\b/gi, "for"],
    [/\bin addition to\b/gi, "plus"],
    [/\bin between\b/gi, "between"],
    [/\bSource configuration ratings remain subject to the stated barrier construction and installation conditions\b/gi, "Source ratings subject to stated barrier construction and installation conditions"],
    [/\bThe entry selection remains separate\b/gi, "Entry selection remains separate"],
    [/\bno missing values have been inferred\b/gi, "no missing values inferred"],
    [/\bto ensure that\b/gi, "to ensure"],
    [/\bat a distance of\b/gi, "at"],
    [/\ba minimum of\b|\bminimum of\b/gi, "min."],
    [/\ba maximum of\b|\bmaximum of\b/gi, "max."],
    [/\bminimum\b\.?/gi, "min."],
    [/\bmaximum\b\.?/gi, "max."],
    [/\bis required to be\b/gi, "must be"],
    [/\bare required to be\b/gi, "must be"],
    [/\bis required for\b/gi, "required for"],
    [/\bare required for\b/gi, "required for"],
    [/\bmust be at least\b/gi, "must be min."],
    [/\bat least\b/gi, "min."],
    [/\bat most\b/gi, "max."],
    [/\bon both sides of the wall\b/gi, "on both wall faces"],
    [/\bon each side of the wall\b/gi, "on each wall face"],
    [/\bfrom the face of the wall\b/gi, "from wall face"],
    [/\bthe (Batt layers) are glued together using\b/gi, "Glue $1 together w/"],
    [/\bAll cut edges, incl\. layer joints and the wall perimeter interface, to be coated\b/gi, "Coat all cut edges, incl. layer joints and wall perimeter interface"],
    [/\binto\s+the\s+aperture\b/gi, "to aperture"],
    [/\bof\s+the\s+damper\b/gi, "of damper"],
    [/\bwall\s+thickness\s+of\b/gi, "wall thickness"],
    [/\b(for|to|over)\s+a\s+distance\s+of\b/gi, "$1"],
    [/\b(?:a\s+)?(min\.|max\.)\s+(depth|width|height|length|thickness)\s+of\b/gi, "$1 $2"],
    [/\bto\s+a\s+depth\s+of(?=\s+\d)/gi, "to depth"],
    [/\bthe\s+full\s+depth\b/gi, "full depth"],
    [/\b(requiring|requires)\s+the\s+use\s+of\b/gi, "$1"],
    [/\bbefore\s+the\s+installation\s+of\b/gi, "before installing"],
    [/\bfollowing\s+the\s+installation\s+of\b/gi, "after installing"],
    [/\bduring\s+the\s+installation\s+of\b/gi, "while installing"],
    [/\ba\s+combination\s+of\s+both\b/gi, "both"],
    [/\band\s+also\b/gi, "and"],
    [/\band\s+then\b/gi, "then"],
    [/\b(?:the\s+)+(apertures?|walls?|floors?|ceilings?|slabs?|substrates?|services?|collars?|boards?|seals?|wraps?|openings?|perimeters?|Batts?|annular\s+gaps?|pipes?|layers?|ends?|edges?|faces?|base|top|underside|framing|steel\s+(?:angles?|beams?|plates?|frames?)|joints?|gaps?|separating\s+element|interfacing\s+element|supporting\s+element|configuration\s+table|complete\s+row|selected\s+configuration|use)\b/gi, "$1"],
    [/(?<!when )\busing\b/gi, "w/"],
    [/\bwith\b/gi, "w/"],
    [/\bper\b/gi, "p/"],
    [/\bw\/\s+a\s+w\/\s+a\b/gi, "w/ a"],
    [/\bAll\s+joints\s+between\s+Batt\s+sections\s+are\s+glued\s+and\s+sealed\s+w\//gi, "Glue and seal all joints between Batt sections w/"],
    [/\bBatt\s+layers\s+are\s+glued\s+together\s+at\s+perimeter\s+bond\s+employing\b/gi, "Glue Batt layers together at perimeter bond w/"],
  ];

  function compact(value) {
    const text = String(value ?? "").replace(/(^[ \t]*|(?<=[.!?])[ \t]+)(?:Source[ \t]+)?Pages?[ \t]+\d+(?:[ \t]*(?:,|&|and|[-–—])[ \t]*\d+)*[ \t]*:[ \t]*/gim, "$1"), protectedText = /https?:\/\/[^\s<>]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|\b[\w.-]+\.(?:pdf|xlsx?|docx?|png|jpe?g|json)\b/gi;
    const prose = part => {
      // Match the export formatter's narrow sentence-stop repair. Keep numeric
      // ranges, decimals and adjacent/spaced ellipses; links are protected below.
      const cleaned = part.replace(pagePointer, "").replace(pageDetails, "")
        .replace(sentenceStopPair, ".").replace(/[ \t]+([,;:])/g, "$1")
        .replace(/(?<=[A-Za-z)\]])[ \t]+\.(?![\d.]|[ \t]*\.)/g, ".");
      return compactRules.reduce((text, [expression, replacement]) => text.replace(expression, replacement), withoutCrossReferences(singleDiameter(cleaned)));
    };
    let result = "", cursor = 0;
    for (const match of text.matchAll(protectedText)) {
      result += prose(text.slice(cursor, match.index)) + match[0]; cursor = match.index + match[0].length;
    }
    let shortened = (result + prose(text.slice(cursor))).replace(/[ \t]+$/gm, "");
    const protectedRanges = [...shortened.matchAll(protectedText)].map(match => [match.index, match.index + match[0].length]);
    const leadingLetter = /^([\s"'\u2018\u201c(\[]*)([A-Za-z])/;
    const originalStart = leadingLetter.exec(text), shortenedStart = leadingLetter.exec(shortened);
    if (originalStart && shortenedStart && /[A-Z]/.test(originalStart[2])
        && !protectedRanges.some(([start, end]) => start <= shortenedStart[1].length && shortenedStart[1].length < end)) {
      const position = shortenedStart[1].length;
      shortened = shortened.slice(0, position) + shortened[position].toUpperCase() + shortened.slice(position + 1);
    }
    // Capitalise sentences after shortening, not words following abbreviations.
    // Match the export formatter; protected URLs, emails and filenames stay exact.
    return shortened.replace(/\.(["'\u2019\u201d)\]]*\s+["'\u2018\u201c(\[]*)([a-z])/g, (match, gap, letter, offset) => {
      const position = offset + 1 + gap.length;
      if (protectedRanges.some(([start, end]) => start <= position && position < end)
          || /\b(?:min|max|incl|approx|figs?|sec|no|vs|etc|e\.g|i\.e)\.$/i.test(shortened.slice(Math.max(0, offset - 12), offset + 1))) return match;
      return `.${gap}${letter.toUpperCase()}`;
    });
  }

  // Match the export formatter. Repair only documented joins; product names,
  // drawing numbers and FRLs cannot be split generically at case or digits.
  const readingPhrases = [
      "PE backing rod", "Unicorn collar", "Ryanfire 502 Board", "Ryan 502 Batts",
      "Ryanfire HP-X", "Ryanfire Mastic", "Brush Grade Mastic", "Ryanfire Servowrap",
      "Trafalgar FyreFLEX", "FIRST Servowrap layer", "OUTER Servowrap", "EACH side",
      "ONE face", "Walsc AAC", "Double DWV PVC stack", "with Servowrap", "of TWrap",
      "on TCard", "supporting floor", "gap as", "starred specimen", "starred note",
      "conclusion p", "detail G", "appendix Table", "assessment Table", "Drawing No",
      "Report No", "neighbouring PF", "corroborates NB", "Group A", "Group B",
      "specimens C", "mm Overlap", "Ryan Mastic", "and service",
  ];
  const joinedPhrases = new Map(readingPhrases.map(phrase => [phrase.replaceAll(" ", "").toLowerCase(), phrase]));
  const joined = new RegExp("(?<![A-Za-z])(?:" + [...joinedPhrases.keys()].sort((a, b) => b.length - a.length).join("|") + ")(?![A-Za-z])", "gi");
  const readingProtected = /https?:\/\/[^\s<>]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|\b[\w.-]+\.(?:pdf|xlsx?|docx?|png|jpe?g|json)\b|\b[0-9a-f]{32,}\b|\bINEX>FLOOR19\b/gi;
  const dimensionChain = /(?<![\w.])(?:\d+(?:\.\d+)?[ \t]*(?:mm|cm)?[ \t]*[xX][ \t]*)+\d+(?:\.\d+)?[ \t]*(?:mm|cm)(?:[23²³])?\b/g;
  const readingSpacing = [
    [/\b(as|in|original|per|selected)(?=(?:FAS|FCO|FC|T|Table)\d)/gi, "$1 "],
    [/(?<=\d)(?=(?:tables?|figures?|details?|instructions?|specimens?|starred|notes?|row|application|contain|layers?|segments|mixed|pipe|and|or|add|corroborates)(?:[A-Z]|\d|\b))/gi, " "],
    [/(?<=\d)(pp?)(?=\d)/g, " $1. "],
    [/\b(PDF|(?:FAS|FCO?|FAR)\d+(?:-\d+)*(?:[ \t]+(?:R(?:ev)?[ \t]*[A-Z\d.]+|Issue[ \t]*\d+|Table[ \t]*\d+[a-z]?))?)[ \t]+pp(?=\d)/g, "$1 pp. "],
    [/\b([OI]D)(?=\d+(?:\.\d+)?mm\b)/g, "$1 "],
    [/(?<=\d)x(?=CAT\d|TPS\d|fibre\b|PVC\b)/g, " × "],
    [/\b(with|of|per|as|the|over)(?=[A-Z]{2,}\b)/g, "$1 "],
    [/\b(a)(?=\d+(?:x\d+)?mm\b)/gi, "$1 "],
    [/\b(Appendix)(?=[A-Z](?:\.\d+|\d+)\b)/gi, "$1 "],
    [/\b(tables?|figures?|sections?|instructions?|pages?|sheet|item)(?=\d)/gi, "$1 "],
    [/\b(add|and|apply|arrangement|assessed|at|callout|cites|claim|complete|contain|elements|established|explicit|extending|five|floor|for|FRL|gap|governs|holes|in|install|into|issue|item|layer|least|literal|local|maintain|maximum|min|minimum|most|nominal|note|notes|of|one|or|original|overall|overlap|perimeter|plus|printed|rated|report|required|rows|secure|selected|selector|separate|source|specimen|standard|the|this|to|use|using|wall|where|wide|with|Servowrap|Shaftliner|FyreSTRAP|FyrePEXHP|TPS)(?=\d)/gi, "$1 "],
    [/(?<=\d)(January|February|March|April|May|June|July|August|September|October|November|December)(?=\d{4}\b)/gi, " $1 "],
    [/(?<=\bIssue \d),(?=\d{1,2} [A-Z][a-z]+ \d{4})/g, ", "],
    [/([,;])(?=[A-Za-z(])/g, "$1 "],
    [/(?<=[A-Za-z]),(?=\d)|,(?=\d{2}SFR\d)/g, ", "],
    [/(;)(?=[\d<>≥≤])/g, "$1 "],
    [/(?<=[A-Za-z)]):(?=[A-Za-z\d<>≥≤])/g, ": "],
    [/(?<=[a-z)])\.(?=(?:Apply|Install|Cut|Fix|Seal|Use|Based|The|Maintain|Fit|Ensure|Form|Allow)\b)/g, ". "],
    [/(?<=[A-Za-z0-9_Øø²³])(?=[≤≥§])/g, " "],
    [/([≤≥§])(?=\d)/g, "$1 "],
    [/(?<=[A-Za-z\d²³])×(?=[A-Za-z\d])/g, " × "],
    [/(?<= )×(?=\d)/g, "× "],
    [/(?<=[A-Za-z0-9_Øø²³])×(?= )/g, " ×"],
  ];
  const readingUnits = [
    [/\bw\/(?=\s)/gi, "with"],
    [/\bp\/(?=\s)/gi, "per"],
    [/\b(M\d+|\d+g)[xX](?=\d+(?:\.\d+)?[ \t]*mm\b)/gi, "$1 × "],
    [/\b(\d+(?:\.\d+)?)(mm|cm|µm|min|m(?=[²³]))(?=\b|[²³]|[23]\b)/gi, "$1 $2"],
  ];

  function joinedPhrase(text) {
    let cursor = 0;
    return joinedPhrases.get(text.toLowerCase()).split(" ").map(word => {
      const value = text.slice(cursor, cursor + word.length);
      cursor += word.length;
      return value;
    }).join(" ");
  }

  function readingText(value, always) {
    const original = String(value ?? ""), parts = [];
    let cursor = 0, changed = false;
    const addProse = text => {
      const spaced = readingSpacing.reduce((part, [expression, replacement]) =>
        part.replace(expression, replacement), text.replace(joined, joinedPhrase));
      changed ||= spaced !== text;
      parts.push({ prose: true, text: spaced });
    };
    for (const match of original.matchAll(readingProtected)) {
      addProse(original.slice(cursor, match.index));
      parts.push({ prose: false, text: match[0] });
      cursor = match.index + match[0].length;
    }
    addProse(original.slice(cursor));
    if (!always && !changed) return compact(original);
    return parts.map(part => part.prose ? readingUnits.reduce((text, [expression, replacement]) =>
      text.replace(expression, replacement), part.text.replace(dimensionChain, chain => chain.replace(/[ \t]*[xX][ \t]*/g, " × "))) : part.text).join("");
  }

  const readable = value => readingText(value, true);
  // Construction details keep their full wording and item references, as in the document export.
  const barrierLabels = new Set(["barrier construction", "separating element", "support construction", "barrier",
    "substrate", "substrate to substrate", "substrate to substate", "type of wall", "approved wall systems",
    "ceiling construction", "supporting floor construction", "supporting wall construction", "reviewed wall construction",
    "floor scope", "wall thickness", "minimum wall thickness"]);
  const componentList = (label, value) => label === "Service Size / Configuration" && /^• \d+[ \t]*[×xX][ \t]/m.test(value);
  const fieldText = (label, value) => readingText(value, label === "Installation Details" || label === "Seal Depth / Fillet Size"
    || barrierLabels.has(String(label).trim().toLowerCase())
    || componentList(label, value) || label === "Service Size / Configuration" && String(value).startsWith("Fix a single layer of waterproofing panel"));

  const selectorRecord = record => /^(?:promat-|trafalgar-selector-)/i.test(String(record?.id || ""));
  function supplierTitle(record, format) {
    const id = String(record?.id || "");
    if (/^tv-[0-9a-f]{40}$/.test(id)) {
      if (record.title && !record.title.includes(id)) return record.title;
      return [record.source_code, record.configuration].filter(Boolean).join(" — ") || "Technical Library item";
    }
    const title = String(record?.title || id);
    // Only supplier selector numbers are presentation noise. Technical IDs,
    // dimensions and ratings remain literal, and navigation keeps record.id.
    return title && format(selectorRecord(record) ? title.replace(/^\s*(Promat|Trafalgar)(?:\s*:\s*|\s+)\d+\s*[—–-]\s*/i, "$1 — ") : title);
  }
  function displayTitle(record, format = String) {
    const title = supplierTitle(record, format);
    const code = String(record?.source_code || "");
    if (!code || title.startsWith(code + " — ") || title.split(/[\s:—–·,;()]+/).includes(code)) return title;
    return title ? `${code} — ${title}` : code;
  }
  function displaySubtitle(record, format = String) {
    const subtitle = String(record?.subtitle || "");
    if (record?.configuration && subtitle.includes(record.configuration)) return subtitle;
    const value = selectorRecord(record) ? subtitle.split("·").map(part => part.trim())
      .filter(part => part && !/^\d+\s+selector variants?$/i.test(part)).join(" · ") : subtitle;
    return value && format(value);
  }
  const hiddenFields = new Set(["diagram captions (visually checked)", "workbook report revision", "reference review", "reference qualification", "published rating qualification", "workbook / source differences", "workbook / source difference", "source information"]);
  const hiddenTechnicalFields = new Set(["source table notes", "source option alignment", "technical basis", "lead time"]);
  function visibleField(record, field, kind = "technical") {
    const label = String(field.label || "").trim().toLowerCase();
    if (hiddenFields.has(label) || kind === "technical" && hiddenTechnicalFields.has(label)) return false;
    const selectorSupplier = selectorRecord(record) || (record.fields || []).some(item =>
      String(item.label).trim().toLowerCase() === "manufacturer" && String(item.value).split(/\r?\n/)
        .some(name => /^(?:promat|trafalgar)$/i.test(name.trim())));
    if (kind === "technical" && selectorSupplier && label === "id" && field.value !== record.source_code &&
        /^(?:\d+|sys_var_\d+_au)(?:\s*\(\+\d+ variants listed below\))?$/i.test(String(field.value).trim())) return false;
    return kind !== "technical" || String(field.value ?? "").trim() !== "" || Boolean(field.images?.length || field.table || field.tables?.length || field.table_links?.length);
  }

  function detailFields(record, kind) {
    const fields = (record.fields || []).filter(field => visibleField(record, field, kind));
    if (kind !== "technical") return { fields };
    const index = fields.findIndex(field => field.label === "Barrier Construction");
    // Preserve the layout supplied by the library. Only style an existing adjacent pair.
    if (index >= 0 && fields[index + 1]?.label === "Service Size / Configuration") {
      return { fields, barrier: fields[index], size: fields[index + 1] };
    }
    return { fields };
  }

  function installationHeading(lines, index) {
    if (!/^Installation (?:through|against)\b/.test(lines[index] || "")) return null;
    let text = "";
    for (let end = index; end < Math.min(lines.length, index + 4); end += 1) {
      if (!lines[end] || marker(lines[end])) return null;
      text = join(text, lines[end]);
      if (/[–—]$/.test(text)) {
        const next = lines.slice(end + 1).find(line => line);
        return marker(next || "")?.ordered ? { text, end } : null;
      }
    }
    return null;
  }

  function marker(line, listContext = false, sourceMarkers = false) {
    // Imported lists can add an outer number to an existing report label.
    // Prefer that explicit label without changing the stored source text.
    if (sourceMarkers) {
      const labelled = /^(?:\d+[.)]\s+)?(\([A-Z]\)|[A-Z]\)|\([1-9]\d?\)|[1-9]\d?\))\s+(.+)$/.exec(line);
      if (labelled) return { ordered: true, number: null, label: labelled[1], text: labelled[2] };
    }
    // A delimiter followed by whitespace is required: 1.5 mm and clauses 3.2
    // are measurements/references, not list markers. Years are not step numbers.
    const numbered = /^((?:([1-9]\d?)[.)]|\(([1-9]\d?)\)))\s+(.+)$/.exec(line);
    if (numbered) {
      let text = numbered[4];
      // An identical repeated prefix is an extraction-format error, not a
      // second step. Do not change distinct subclauses such as 2.2 or 2. 3.
      while (text.startsWith(`${numbered[1]} `)) text = text.slice(numbered[1].length).trimStart();
      return { ordered: true, number: Number(numbered[2] || numbered[3]), text };
    }
    // A spaced FRL dash is still part of the rating. A lone negative number is
    // not a bullet, but quantified service lines and established lists are.
    if (/^[-−–]\s+\//.test(line)) return null;
    const quantified = /^[-−–]\s+\d+\s*[×x]\s/.test(line);
    const bullet = (listContext || quantified ? /^(?:[•●▪‣◦*−–-])\s+(.+)$/ : /^(?:[•●▪‣◦*]|[-−–](?=\s+[^\d]))\s+(.+)$/).exec(line);
    return bullet ? { ordered: false, text: bullet[1] } : null;
  }

  // Selected technical configurations can include a paragraph of explicitly
  // labelled source lines. Recognise whole paragraphs so hard-wrapped prose
  // and conditions within numbered steps stay attached to their instructions.
  const installationFieldLine = /^(Barrier Construction|Service|Service Size \/ Configuration|Service Wrap|Seal Depth \/ Fillet Size|Fixings|Location|Batt Location|Local Protection|Collar):\s*(.+)$/i;
  function installationFieldBlock(lines, start) {
    if ((start > 0 && lines[start - 1]) || !installationFieldLine.test(lines[start])) return null;
    const entries = [];
    let index = start;
    for (; index < lines.length && lines[index]; index++) {
      const match = installationFieldLine.exec(lines[index]);
      if (!match) return null;
      entries.push({ label: match[1], text: match[2] });
    }
    return { block: { type: "fields", entries }, end: index - 1 };
  }

  function parse(value, { sourceMarkers = false, installation = false } = {}) {
    const lines = String(value ?? "").replace(/\r\n?|[\f\u2028\u2029]/g, "\n").split("\n").map(cleanLine);
    const blocks = [];
    let paragraph = null, list = null, item = null, nested = null, nestedItem = null, gap = false;
    const end = () => { paragraph = null; list = null; item = null; nested = null; nestedItem = null; gap = false; };
    const addParagraph = text => { paragraph = { type: "paragraph", text }; blocks.push(paragraph); };
    const addItem = (target, found) => {
      const result = { text: found.text, children: [] };
      if (found.ordered) result.number = found.number;
      if (found.label) result.label = found.label;
      target.items.push(result);
      return result;
    };

    for (let index = 0; index < lines.length; index += 1) {
      let line = lines[index];
      if (!line) { gap = true; continue; }
      if (sourcePage.test(line)) { end(); continue; }
      if (installation) {
        const group = installationFieldBlock(lines, index);
        if (group) { end(); blocks.push(group.block); index = group.end; continue; }
      }
      // These source headings separate alternative procedures. Their trailing
      // dash and following numbered step distinguish them from wrapped prose.
      const section = installationHeading(lines, index);
      if (section) { end(); addParagraph(section.text); index = section.end; end(); continue; }
      if (/^With\b/.test(line) && installationHeading(lines, index + 1)) { end(); addParagraph(line); end(); continue; }
      if (/^Notes?:\s+\S/i.test(line)) { end(); addParagraph(line); continue; }
      // PDF extraction occasionally puts a bullet on its own line. Join it to
      // the following content, never render an empty list item.
      if (/^[•●▪‣◦*−–-]$/.test(line)) {
        const next = lines.findIndex((candidate, candidateIndex) => candidateIndex > index && candidate);
        if (next !== -1 && !sourcePage.test(lines[next]) && !marker(lines[next])) {
          line = `${line} ${lines[next]}`;
          index = next;
        } else {
          // Keep unmatched punctuation as text instead of discarding evidence.
          end(); addParagraph(line); continue;
        }
      }
      const found = marker(line, Boolean(nested || list && !list.ordered || /:$/.test((item || paragraph)?.text || "")), sourceMarkers);
      if (found) {
        paragraph = null;
        if (!found.ordered && list?.ordered && item && (nested || /:$/.test(item.text))) {
          if (!nested) { nested = { type: "list", ordered: false, items: [] }; item.children.push(nested); }
          nestedItem = addItem(nested, found);
        } else {
          // Numbering resets represent a new list; gaps/skipped numbers retain
          // their explicit values so a source step is never silently renumbered.
          if (!list || list.ordered !== found.ordered || Boolean(found.label) !== Boolean(item?.label) || found.ordered && found.number !== null && found.number <= item.number) {
            list = { type: "list", ordered: found.ordered, items: [] }; blocks.push(list);
          }
          item = addItem(list, found); nested = null; nestedItem = null;
        }
        gap = false; continue;
      }
      const current = nestedItem || item || paragraph;
      // A short colon-ending line can be the end of a wrapped instruction,
      // e.g. "install the 1st layer of\nFIREFLYBatt using:". Keep that intro
      // with its step so the following bullets belong to the same operation.
      const continuesIntro = current && !/[.!?:]$/.test(current.text) && (/^[a-z]/.test(line) || endsInConnector(current.text));
      if (heading(line) && (!continuesIntro || /^(?:NOTE[S]?:|OR)$/.test(line))) { end(); addParagraph(line); continue; }
      if (longHeading(line) && (!current || /[.!?]$/.test(current.text))) { end(); addParagraph(line); continue; }
      // A period extracted onto a separate line belongs to its sentence. If
      // that sentence already ends with a period, it is duplicate punctuation.
      if (line === "." && current) {
        if (!current.text.endsWith(".")) current.text += ".";
        gap = false; continue;
      }
      // Blank lines inside a wrapped sentence are PDF layout gaps. Genuine
      // paragraph breaks after a complete sentence remain paragraph breaks.
      if (gap && current && /[.!?:]$/.test(current.text) && !/^[a-z]/.test(line)) end();
      if (nestedItem) nestedItem.text = join(nestedItem.text, line);
      else if (item) item.text = join(item.text, line);
      else if (paragraph && !heading(paragraph.text) && !longHeading(paragraph.text)) paragraph.text = join(paragraph.text, line);
      else addParagraph(line);
      gap = false;
    }
    return blocks;
  }

  function render(document, value, options) {
    const components = componentList(options?.fieldLabel, value);
    const display = components ? readable : options?.fieldLabel ? text => fieldText(options.fieldLabel, text)
      : options?.compact ? compact : text => text;
    const renderBlock = block => {
      if (block.type === "fields") {
        const definitions = document.createElement("dl");
        definitions.className = "library-installation-fields";
        for (const entry of block.entries) {
          const label = document.createElement("dt"), value = document.createElement("dd");
          label.textContent = entry.label; value.textContent = display(entry.text);
          definitions.append(label, value);
        }
        return definitions;
      }
      const first = block.type === "list" ? block.items[0] : null;
      const standalone = first && block.ordered && block.items.length === 1 && first.number === 1
        && !first.label && !first.children.length && options?.fieldLabel && options.fieldLabel !== "Installation Details";
      if (block.type === "paragraph" || standalone) {
        const paragraph = document.createElement("p"); paragraph.textContent = display(standalone ? first.text : block.text); return paragraph;
      }
      const list = document.createElement(block.ordered ? "ol" : "ul");
      if (block.items[0].label) list.className = "library-source-labelled-list";
      else if (block.ordered && block.items[0].number !== 1) list.setAttribute("start", String(block.items[0].number));
      for (const item of block.items) {
        const element = document.createElement("li");
        if (item.label) element.setAttribute("data-source-marker", item.label);
        else if (block.ordered) element.setAttribute("value", String(item.number));
        // Number markers are rendered by <ol>, but their full stop still starts
        // a sentence. Keep that context for the shared display/export rule.
        const prefix = (options?.compact || options?.fieldLabel) && block.ordered && !item.label ? `${item.number}. ` : "";
        element.textContent = display(prefix + item.text).slice(prefix.length);
        element.append(...item.children.map(renderBlock));
        list.append(element);
      }
      return list;
    };
    // Complete field lines must be compared before wrapped-line parsing joins
    // them into prose. This is a display copy; parse(value) keeps the source.
    const text = options?.compact || options?.fieldLabel ? singleDiameter(String(value ?? "")) : value;
    const sections = components ? text.split(/\r?\n[ \t]*\r?\n/) : [text];
    // Keep a supplier's option label inside its step when the whole procedure already has step numbers.
    const numberedInstallation = options?.fieldLabel === "Installation Details" && options.sourceMarkers
      && text.split(/\r?\n/).filter(line => line.trim()).every((line, i) => line.startsWith(`${i + 1}. `));
    const parseOptions = numberedInstallation ? { ...options, sourceMarkers: false } : options;
    return sections.flatMap(section => parse(section, parseOptions)).map(renderBlock);
  }

  function protectIllustration(image) {
    image.draggable = false;
    image.addEventListener("contextmenu", event => event.preventDefault());
    image.addEventListener("dragstart", event => event.preventDefault());
  }

  function illustrationCaption(doc, href, caption = doc.createElement("figcaption")) {
    caption.replaceChildren();
    caption.className = "helper";
    caption.setAttribute("lang", "en");
    caption.setAttribute("translate", "no");
    const text = "Contact the manufacturer for further information";
    let url;
    try { url = new URL(href); } catch { /* An unrecognised supplier has no verified destination. */ }
    if (url?.protocol === "https:" && !url.username && !url.password) {
      const contact = doc.createElement("a");
      contact.href = url.href;
      contact.target = "_blank";
      contact.rel = "noopener noreferrer";
      contact.textContent = text;
      caption.append(contact);
    } else caption.textContent = text;
    return caption;
  }

  const api = Object.freeze({ parse, render, compact, readable, fieldText, componentList, displayTitle, displaySubtitle, visibleField, detailFields, illustrationCaption, protectIllustration });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.LibraryDetailText = api;
})(typeof window !== "undefined" ? window : globalThis);
