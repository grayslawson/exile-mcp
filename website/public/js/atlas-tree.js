(function () {
  "use strict";

  var DATA_URL = "/data/atlas-trees.json";
  var SVG_NS = "http://www.w3.org/2000/svg";
  var dataPromise = null;
  var tooltipEl = null;
  var pinnedState = null; // { instance, hash }
  var instanceSeq = 0;

  var NODE_RADIUS = {
    start: 46,
    small: 24,
    notable: 36,
    keystone: 44,
  };

  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  function htmlEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function loadData(customUrl) {
    var url = customUrl || DATA_URL;
    if (url === DATA_URL && dataPromise) return dataPromise;
    var promise = fetch(url, { credentials: "same-origin" }).then(function (res) {
      if (!res.ok) {
        throw new Error("Failed to load Atlas tree data (" + res.status + ")");
      }
      return res.json();
    });
    if (url === DATA_URL) {
      dataPromise = promise.catch(function (err) {
        dataPromise = null;
        throw err;
      });
      return dataPromise;
    }
    return promise;
  }

  function parseJsonAttr(el, name, fallback) {
    var raw = el.getAttribute(name);
    if (!raw || !raw.trim()) return fallback;
    try {
      return JSON.parse(raw);
    } catch (_err) {
      return fallback;
    }
  }

  function parseListAttr(el, name) {
    var raw = el.getAttribute(name);
    if (!raw || !raw.trim()) return [];
    var trimmed = raw.trim();
    if (trimmed.charAt(0) === "[") {
      try {
        var parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_err) {
        return [];
      }
    }
    return trimmed
      .split(",")
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
  }

  function buildAdjacency(tree) {
    var adj = Object.create(null);
    var hashes = Object.keys(tree.nodes);
    for (var i = 0; i < hashes.length; i++) {
      adj[hashes[i]] = [];
    }
    for (var j = 0; j < tree.edges.length; j++) {
      var e = tree.edges[j];
      var a = String(e[0]);
      var b = String(e[1]);
      if (adj[a]) adj[a].push(b);
      if (adj[b]) adj[b].push(a);
    }
    return adj;
  }

  function buildNameIndex(tree) {
    var byName = Object.create(null);
    var hashes = Object.keys(tree.nodes);
    for (var i = 0; i < hashes.length; i++) {
      var h = hashes[i];
      var node = tree.nodes[h];
      var key = String(node.name || "").trim().toLowerCase();
      if (!key) continue;
      if (!byName[key]) byName[key] = [];
      byName[key].push(h);
    }
    return byName;
  }

  function resolveRefCandidates(ref, tree, nameIndex) {
    if (ref === null || ref === undefined) return [];
    if (typeof ref === "number" && isFinite(ref)) {
      var numKey = String(Math.round(ref));
      return tree.nodes[numKey] ? [numKey] : [];
    }
    var str = String(ref).trim();
    if (!str) return [];
    if (/^\d+$/.test(str) && tree.nodes[str]) {
      return [str];
    }
    var lower = str.toLowerCase();
    return nameIndex[lower] ? nameIndex[lower].slice() : [];
  }

  function bfsDistancesFrom(sources, adj) {
    var dist = Object.create(null);
    var queue = [];
    for (var i = 0; i < sources.length; i++) {
      var s = String(sources[i]);
      if (dist[s] === undefined) {
        dist[s] = 0;
        queue.push(s);
      }
    }
    var head = 0;
    while (head < queue.length) {
      var cur = queue[head++];
      var nexts = adj[cur] || [];
      for (var j = 0; j < nexts.length; j++) {
        var nxt = nexts[j];
        if (dist[nxt] === undefined) {
          dist[nxt] = dist[cur] + 1;
          queue.push(nxt);
        }
      }
    }
    return dist;
  }

  function shortestPathFromSet(sourceSet, target, adj) {
    if (sourceSet.has(target)) return [target];
    var prev = Object.create(null);
    var queue = [];
    sourceSet.forEach(function (s) {
      prev[s] = "";
      queue.push(s);
    });
    var head = 0;
    while (head < queue.length) {
      var cur = queue[head++];
      var nexts = adj[cur] || [];
      for (var i = 0; i < nexts.length; i++) {
        var nxt = nexts[i];
        if (prev[nxt] !== undefined) continue;
        prev[nxt] = cur;
        if (nxt === target) {
          var path = [];
          var step = target;
          while (step !== "") {
            path.push(step);
            step = prev[step];
          }
          path.reverse();
          return path;
        }
        queue.push(nxt);
      }
    }
    return [];
  }

  function resolveNodeSetAndPaths(refs, tree, adj, nameIndex, autoPath) {
    var rootKey = String(tree.root);
    var explicitUnique = [];
    var ambiguous = [];
    var unresolved = [];
    var seenUnique = new Set();

    for (var i = 0; i < refs.length; i++) {
      var candidates = resolveRefCandidates(refs[i], tree, nameIndex);
      if (candidates.length === 1) {
        if (!seenUnique.has(candidates[0])) {
          seenUnique.add(candidates[0]);
          explicitUnique.push(candidates[0]);
        }
      } else if (candidates.length > 1) {
        ambiguous.push(candidates);
      } else {
        unresolved.push(String(refs[i]));
      }
    }

    var allocated = new Set();
    var rootDist = bfsDistancesFrom([rootKey], adj);

    if (autoPath) {
      allocated.add(rootKey);
      // Connect unique targets ordered by distance from root, always branching from the
      // closest node in the already-connected component to keep routes compact.
      explicitUnique.sort(function (a, b) {
        return (rootDist[a] || 999) - (rootDist[b] || 999) || Number(a) - Number(b);
      });
      for (var u = 0; u < explicitUnique.length; u++) {
        var target = explicitUnique[u];
        var path = shortestPathFromSet(allocated, target, adj);
        for (var p = 0; p < path.length; p++) {
          allocated.add(path[p]);
        }
      }
      // Resolve ambiguous names (e.g., repeated small travel nodes) to closest unused candidate.
      for (var m = 0; m < ambiguous.length; m++) {
        var cands = ambiguous[m];
        var chosen = null;
        var chosenPath = null;
        for (var c = 0; c < cands.length; c++) {
          var cand = cands[c];
          if (allocated.has(cand)) {
            chosen = cand;
            chosenPath = [];
            break;
          }
          var tryPath = shortestPathFromSet(allocated, cand, adj);
          if (tryPath.length > 0 && (!chosenPath || tryPath.length < chosenPath.length)) {
            chosen = cand;
            chosenPath = tryPath;
          }
        }
        if (chosen && chosenPath) {
          allocated.add(chosen);
          for (var cp = 0; cp < chosenPath.length; cp++) {
            allocated.add(chosenPath[cp]);
          }
        }
      }
    } else {
      for (var k = 0; k < explicitUnique.length; k++) {
        allocated.add(explicitUnique[k]);
      }
      for (var m2 = 0; m2 < ambiguous.length; m2++) {
        var pick = ambiguous[m2].find(function (cand) {
          return !allocated.has(cand);
        }) || ambiguous[m2][0];
        if (pick) allocated.add(pick);
      }
    }

    return { allocated: allocated, unresolved: unresolved };
  }

  function resolveKeyMap(obj, tree, nameIndex, preferredSet) {
    var out = Object.create(null);
    if (!obj || typeof obj !== "object") return out;
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var cands = resolveRefCandidates(k, tree, nameIndex);
      if (cands.length === 0) continue;
      if (cands.length === 1) {
        out[cands[0]] = obj[k];
      } else {
        var assigned = false;
        if (preferredSet) {
          for (var j = 0; j < cands.length; j++) {
            if (preferredSet.has(cands[j]) && out[cands[j]] === undefined) {
              out[cands[j]] = obj[k];
              assigned = true;
              break;
            }
          }
        }
        if (!assigned) {
          out[cands[0]] = obj[k];
        }
      }
    }
    return out;
  }

  function resolveOptionalSet(refs, tree, nameIndex, allocatedSet) {
    var optional = new Set();
    for (var i = 0; i < refs.length; i++) {
      var cands = resolveRefCandidates(refs[i], tree, nameIndex);
      if (cands.length === 0) continue;
      for (var j = 0; j < cands.length; j++) {
        if (!allocatedSet.has(cands[j])) {
          optional.add(cands[j]);
          break;
        }
      }
    }
    return optional;
  }

  function matchVariant(node, rawChoice) {
    if (!node || !Array.isArray(node.variants) || !rawChoice) return null;
    var target = String(rawChoice).trim().toLowerCase();
    if (!target) return null;

    var i, v, vName, vId, colonIdx, suffix;
    // 1. Exact id match
    for (i = 0; i < node.variants.length; i++) {
      v = node.variants[i];
      vId = String(v.id || "").toLowerCase();
      if (vId === target) return v;
    }
    // 2. Exact full name match
    for (i = 0; i < node.variants.length; i++) {
      v = node.variants[i];
      vName = String(v.name || "").toLowerCase();
      if (vName === target) return v;
    }
    // 3. Exact suffix after ":" (e.g. "Balance of Power: Ulaman" -> "Ulaman")
    for (i = 0; i < node.variants.length; i++) {
      v = node.variants[i];
      vName = String(v.name || "").toLowerCase();
      colonIdx = vName.indexOf(":");
      suffix = colonIdx >= 0 ? vName.slice(colonIdx + 1).trim() : vName;
      if (suffix === target) return v;
    }
    // 4. Case-insensitive substring match
    for (i = 0; i < node.variants.length; i++) {
      v = node.variants[i];
      vName = String(v.name || "").toLowerCase();
      if (vName.indexOf(target) !== -1) return v;
    }
    return null;
  }

  function shortVariantLabel(variant) {
    if (!variant || !variant.name) return "";
    var idx = variant.name.indexOf(":");
    return idx >= 0 ? variant.name.slice(idx + 1).trim() : variant.name;
  }

  function polygonPoints(cx, cy, sides, radius, offsetAngle) {
    var pts = [];
    for (var i = 0; i < sides; i++) {
      var angle = offsetAngle + (2 * Math.PI * i) / sides;
      var x = cx + radius * Math.cos(angle);
      var y = cy + radius * Math.sin(angle);
      pts.push(x.toFixed(1) + "," + y.toFixed(1));
    }
    return pts.join(" ");
  }

  function starPoints(cx, cy, spikes, outerR, innerR, offsetAngle) {
    var pts = [];
    for (var i = 0; i < spikes * 2; i++) {
      var r = i % 2 === 0 ? outerR : innerR;
      var angle = offsetAngle + (Math.PI * i) / spikes;
      pts.push((cx + r * Math.cos(angle)).toFixed(1) + "," + (cy + r * Math.sin(angle)).toFixed(1));
    }
    return pts.join(" ");
  }

  function buildEdgePath(n1, n2, splineOrbit, orbitRadii) {
    if (!splineOrbit || !orbitRadii) {
      return "M " + n1.x + " " + n1.y + " L " + n2.x + " " + n2.y;
    }
    var r = orbitRadii[Math.abs(splineOrbit)] || 0;
    var dx = n2.x - n1.x;
    var dy = n2.y - n1.y;
    var dist = Math.hypot(dx, dy);
    if (!r || dist === 0) {
      return "M " + n1.x + " " + n1.y + " L " + n2.x + " " + n2.y;
    }
    var arcR = Math.max(r, dist / 2 + 0.5);
    var sweep = splineOrbit > 0 ? 1 : 0;
    return "M " + n1.x + " " + n1.y + " A " + arcR + " " + arcR + " 0 0 " + sweep + " " + n2.x + " " + n2.y;
  }

  function ensureTooltip() {
    if (tooltipEl) return tooltipEl;
    tooltipEl = htmlEl("div", "exile-atlas-tooltip");
    tooltipEl.setAttribute("role", "tooltip");
    tooltipEl.setAttribute("aria-hidden", "true");
    document.body.appendChild(tooltipEl);

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && pinnedState) {
        unpinTooltip();
      }
    });
    document.addEventListener("pointerdown", function (ev) {
      if (!pinnedState) return;
      if (tooltipEl.contains(ev.target)) return;
      if (ev.target && ev.target.closest && ev.target.closest(".ea-node")) return;
      unpinTooltip();
    });
    return tooltipEl;
  }

  function positionTooltip(anchorX, anchorY) {
    var tip = ensureTooltip();
    var pad = 12;
    var offset = 16;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var rect = tip.getBoundingClientRect();
    var w = rect.width || 300;
    var h = rect.height || 140;

    var left = anchorX + offset;
    if (left + w + pad > vw) {
      left = anchorX - w - offset;
    }
    if (left < pad) left = Math.max(pad, vw - w - pad);

    var top = anchorY + offset;
    if (top + h + pad > vh) {
      top = Math.max(pad, vh - h - pad);
    }
    if (top < pad) top = pad;

    tip.style.left = Math.round(left) + "px";
    tip.style.top = Math.round(top) + "px";
  }

  function renderTooltipContent(instance, hash) {
    var tip = ensureTooltip();
    var node = instance.tree.nodes[hash];
    if (!node) return;

    tip.style.setProperty("--eat-accent", instance.tree.accent);
    tip.textContent = "";

    var status = instance.allocated.has(hash)
      ? "allocated"
      : instance.optional.has(hash)
        ? "optional"
        : "unallocated";

    var head = htmlEl("div", "eat-head");
    var titleCls = "eat-title" + (node.type === "small" ? " is-small" : node.type === "keystone" ? " is-keystone" : "");
    head.appendChild(htmlEl("h4", titleCls, node.name));

    var badges = htmlEl("div", "eat-badges");
    var typeLabel = node.type === "start" ? "Start" : node.type.charAt(0).toUpperCase() + node.type.slice(1);
    badges.appendChild(htmlEl("span", "eat-badge", typeLabel));
    var statusLabel = status === "allocated" ? "Allocated" : status === "optional" ? "Optional Swap" : "Unallocated";
    badges.appendChild(htmlEl("span", "eat-badge eat-badge--" + status, statusLabel));
    if (node.free) {
      badges.appendChild(htmlEl("span", "eat-badge eat-badge--free", "0 pt"));
    }
    head.appendChild(badges);
    tip.appendChild(head);

    if (node.stats && node.stats.length > 0) {
      var statsWrap = htmlEl("div", "eat-stats");
      for (var i = 0; i < node.stats.length; i++) {
        statsWrap.appendChild(htmlEl("p", "eat-stat", node.stats[i]));
      }
      tip.appendChild(statsWrap);
    } else if (node.type === "start") {
      var startStats = htmlEl("div", "eat-stats");
      startStats.appendChild(htmlEl("p", "eat-stat", "Starting point for the " + instance.tree.label + " Atlas tree."));
      tip.appendChild(startStats);
    }

    var note = instance.notes[hash];
    if (note) {
      tip.appendChild(htmlEl("div", "eat-note", note));
    }

    if (node.variants && node.variants.length > 0) {
      var chosenRaw = instance.choices[hash];
      var chosenVariant = chosenRaw ? matchVariant(node, chosenRaw) : null;
      var varWrap = htmlEl("div", "eat-variants");
      var headerText = chosenVariant
        ? "Selector Options (" + node.variants.length + ") — Guide Picks " + shortVariantLabel(chosenVariant)
        : "Selector Options (" + node.variants.length + ")";
      varWrap.appendChild(htmlEl("div", "eat-variants-label", headerText));

      for (var v = 0; v < node.variants.length; v++) {
        var opt = node.variants[v];
        var isSelected = chosenVariant && chosenVariant.id === opt.id;
        var card = htmlEl("div", "eat-variant" + (isSelected ? " is-selected" : ""));
        var nameRow = htmlEl("div", "eat-variant-name");
        nameRow.appendChild(htmlEl("span", "", (isSelected ? "✓ " : "") + shortVariantLabel(opt)));
        if (isSelected) {
          nameRow.appendChild(htmlEl("span", "eat-variant-tag", "Guide Choice"));
        }
        card.appendChild(nameRow);

        if (opt.stats && opt.stats.length > 0) {
          for (var s = 0; s < opt.stats.length; s++) {
            card.appendChild(htmlEl("p", "eat-variant-stat", opt.stats[s]));
          }
        } else {
          card.appendChild(htmlEl("p", "eat-variant-empty", "Selects: " + opt.name));
        }
        varWrap.appendChild(card);
      }
      tip.appendChild(varWrap);
    }

    var meta = htmlEl("div", "eat-meta");
    meta.appendChild(htmlEl("span", "", instance.tree.label + " · PoE2 " + instance.version));
    meta.appendChild(htmlEl("span", "", "#" + hash));
    tip.appendChild(meta);
  }

  function showTooltip(instance, hash, x, y, pinned) {
    var tip = ensureTooltip();
    renderTooltipContent(instance, hash);
    tip.classList.add("is-visible");
    tip.setAttribute("aria-hidden", "false");
    if (pinned) {
      if (pinnedState && pinnedState.instance && pinnedState.hash) {
        setNodeActive(pinnedState.instance, pinnedState.hash, false);
      }
      pinnedState = { instance: instance, hash: hash };
      tip.classList.add("is-pinned");
      setNodeActive(instance, hash, true);
    } else {
      tip.classList.remove("is-pinned");
    }
    positionTooltip(x, y);
  }

  function hideTooltip(force) {
    if (!tooltipEl) return;
    if (pinnedState && !force) return;
    tooltipEl.classList.remove("is-visible", "is-pinned");
    tooltipEl.setAttribute("aria-hidden", "true");
  }

  function unpinTooltip() {
    if (pinnedState) {
      setNodeActive(pinnedState.instance, pinnedState.hash, false);
      pinnedState = null;
    }
    hideTooltip(true);
  }

  function setNodeActive(instance, hash, active) {
    var el = instance.nodeEls[hash];
    if (el) el.classList.toggle("is-active", !!active);
  }

  function getNodeScreenAnchor(instance, hash) {
    var el = instance.nodeEls[hash];
    if (!el) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    var rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function computePointCount(tree, allocated) {
    var count = 0;
    allocated.forEach(function (h) {
      var n = tree.nodes[h];
      if (n && n.type !== "start" && !n.free) count++;
    });
    return count;
  }

  function renderInstance(container, fullData, opts) {
    var treeKey = String(opts.tree || container.getAttribute("data-tree") || "core").toLowerCase();
    var tree = fullData.trees && fullData.trees[treeKey];
    if (!tree) {
      container.textContent = "";
      var errBox = htmlEl("div", "exile-atlas-viewport");
      errBox.appendChild(htmlEl("div", "exile-atlas-status is-error", 'Unknown Atlas tree "' + treeKey + '".'));
      container.appendChild(errBox);
      return null;
    }

    var seq = ++instanceSeq;
    var title = opts.title || container.getAttribute("data-title") || (tree.label + " Atlas Tree");
    var autoPathAttr = opts.autoPath !== undefined ? String(opts.autoPath) : container.getAttribute("data-auto-path");
    var autoPath = autoPathAttr === null || autoPathAttr === undefined ? true : autoPathAttr.toLowerCase() !== "false";

    var nodeRefs = Array.isArray(opts.nodes) ? opts.nodes : parseListAttr(container, "data-nodes");
    var optionalRefs = Array.isArray(opts.optional) ? opts.optional : parseListAttr(container, "data-optional");
    var choicesRaw = opts.choices && typeof opts.choices === "object" ? opts.choices : parseJsonAttr(container, "data-choices", {});
    var notesRaw = opts.notes && typeof opts.notes === "object" ? opts.notes : parseJsonAttr(container, "data-notes", {});

    var adj = buildAdjacency(tree);
    var nameIndex = buildNameIndex(tree);
    var resolved = resolveNodeSetAndPaths(nodeRefs, tree, adj, nameIndex, autoPath);
    var allocated = resolved.allocated;
    var optional = resolveOptionalSet(optionalRefs, tree, nameIndex, allocated);
    var choices = resolveKeyMap(choicesRaw, tree, nameIndex, allocated);
    var notes = resolveKeyMap(notesRaw, tree, nameIndex, allocated);

    if (resolved.unresolved.length > 0 && window.console && console.warn) {
      console.warn("[ExileAtlasTree:" + treeKey + "] Unresolved node refs:", resolved.unresolved);
    }

    var pointCount = computePointCount(tree, allocated);
    var optCount = optional.size;

    container.style.setProperty("--ea-accent", tree.accent);
    container.setAttribute("data-tree", treeKey);
    container.setAttribute("data-points-used", String(pointCount));
    container.setAttribute("data-points-max", String(tree.maxPoints));
    container.textContent = "";

    // Header
    var header = htmlEl("div", "exile-atlas-header");
    var heading = htmlEl("div", "exile-atlas-heading");
    heading.appendChild(htmlEl("h3", "exile-atlas-title", title));

    var counterCls = "exile-atlas-counter" + (pointCount > tree.maxPoints ? " is-over" : "");
    heading.appendChild(htmlEl("span", counterCls, pointCount + " / " + tree.maxPoints + " pts"));
    if (optCount > 0) {
      heading.appendChild(htmlEl("span", "exile-atlas-opt-badge", optCount + " optional"));
    }
    header.appendChild(heading);

    var controls = htmlEl("div", "exile-atlas-controls");
    var btnZoomIn = htmlEl("button", "exile-atlas-btn exile-atlas-btn--icon", "+");
    btnZoomIn.type = "button";
    btnZoomIn.title = "Zoom in";
    btnZoomIn.setAttribute("aria-label", "Zoom in");

    var btnZoomOut = htmlEl("button", "exile-atlas-btn exile-atlas-btn--icon", "−");
    btnZoomOut.type = "button";
    btnZoomOut.title = "Zoom out";
    btnZoomOut.setAttribute("aria-label", "Zoom out");

    var btnReset = htmlEl("button", "exile-atlas-btn", "Reset View");
    btnReset.type = "button";

    var drawerId = "ea-drawer-" + seq;
    var btnList = htmlEl("button", "exile-atlas-btn", "Show Allocated List");
    btnList.type = "button";
    btnList.setAttribute("aria-expanded", "false");
    btnList.setAttribute("aria-controls", drawerId);

    controls.appendChild(btnZoomIn);
    controls.appendChild(btnZoomOut);
    controls.appendChild(btnReset);
    controls.appendChild(btnList);
    header.appendChild(controls);
    container.appendChild(header);

    // Viewport + SVG
    var viewport = htmlEl("div", "exile-atlas-viewport");
    var customHeight = container.getAttribute("data-height");
    if (customHeight) {
      viewport.style.height = /^\d+$/.test(customHeight) ? customHeight + "px" : customHeight;
    }

    var bounds = tree.bounds;
    var bw = bounds.maxX - bounds.minX;
    var bh = bounds.maxY - bounds.minY;
    var cx = (bounds.minX + bounds.maxX) / 2;
    var cy = (bounds.minY + bounds.maxY) / 2;

    var svg = svgEl("svg", {
      class: "exile-atlas-svg",
      viewBox: bounds.minX + " " + bounds.minY + " " + bw + " " + bh,
      role: "img",
      "aria-label": title + " interactive passive tree (" + pointCount + " of " + tree.maxPoints + " points allocated)",
    });

    var defs = svgEl("defs", null, svg);
    var glowId = "ea-glow-" + seq;
    var glow = svgEl("filter", {
      id: glowId,
      x: "-35%",
      y: "-35%",
      width: "170%",
      height: "170%",
    }, defs);
    svgEl("feGaussianBlur", { in: "SourceGraphic", stdDeviation: "11", result: "blur" }, glow);
    var merge = svgEl("feMerge", null, glow);
    svgEl("feMergeNode", { in: "blur" }, merge);
    svgEl("feMergeNode", { in: "SourceGraphic" }, merge);

    var vignetteId = "ea-vig-" + seq;
    var vig = svgEl("radialGradient", { id: vignetteId, cx: "50%", cy: "48%", r: "65%" }, defs);
    svgEl("stop", { offset: "0%", "stop-color": tree.accent, "stop-opacity": "0.10" }, vig);
    svgEl("stop", { offset: "55%", "stop-color": "#111524", "stop-opacity": "0.18" }, vig);
    svgEl("stop", { offset: "100%", "stop-color": "#05060a", "stop-opacity": "0.75" }, vig);

    // Layer 0: Astrolabe rings backdrop
    var backdrop = svgEl("g", { class: "ea-backdrop", "pointer-events": "none" }, svg);
    svgEl("rect", {
      x: bounds.minX - bw,
      y: bounds.minY - bh,
      width: bw * 3,
      height: bh * 3,
      fill: "url(#" + vignetteId + ")",
    }, backdrop);

    var baseR = Math.min(bw, bh) * 0.48;
    var ringScales = [0.42, 0.72, 1.0, 1.28];
    for (var rs = 0; rs < ringScales.length; rs++) {
      svgEl("circle", {
        cx: cx,
        cy: cy,
        r: Math.round(baseR * ringScales[rs]),
        fill: "none",
        stroke: rs === 2 ? tree.accent : "#d6ad60",
        "stroke-opacity": rs === 2 ? "0.11" : "0.06",
        "stroke-width": rs === 2 ? "4" : "2.5",
        "stroke-dasharray": rs % 2 === 1 ? "18 18" : "none",
      }, backdrop);
    }

    // Subtle compass crosshairs centered on tree root
    var rootNode = tree.nodes[String(tree.root)];
    if (rootNode) {
      var tickR = Math.max(bw, bh) * 0.65;
      svgEl("line", {
        x1: rootNode.x - tickR,
        y1: rootNode.y,
        x2: rootNode.x + tickR,
        y2: rootNode.y,
        stroke: "#d6ad60",
        "stroke-opacity": "0.05",
        "stroke-width": "2.5",
      }, backdrop);
      svgEl("line", {
        x1: rootNode.x,
        y1: rootNode.y - tickR,
        x2: rootNode.x,
        y2: rootNode.y + tickR,
        stroke: "#d6ad60",
        "stroke-opacity": "0.05",
        "stroke-width": "2.5",
      }, backdrop);
    }

    // Layer 1: Edges (unallocated, optional, allocated glow, allocated core)
    var edgeGroup = svgEl("g", { class: "ea-edges" }, svg);
    var allocGlowGroup = svgEl("g", { class: "ea-edges-glow", filter: "url(#" + glowId + ")" }, svg);
    var allocEdgeGroup = svgEl("g", { class: "ea-edges-alloc" }, svg);

    for (var ei = 0; ei < tree.edges.length; ei++) {
      var edge = tree.edges[ei];
      var aKey = String(edge[0]);
      var bKey = String(edge[1]);
      var n1 = tree.nodes[aKey];
      var n2 = tree.nodes[bKey];
      if (!n1 || !n2) continue;
      var d = buildEdgePath(n1, n2, edge[2], fullData.orbitRadii);
      var aAlloc = allocated.has(aKey);
      var bAlloc = allocated.has(bKey);
      var aOpt = optional.has(aKey);
      var bOpt = optional.has(bKey);

      if (aAlloc && bAlloc) {
        svgEl("path", { d: d, class: "ea-edge-glow" }, allocGlowGroup);
        svgEl("path", { d: d, class: "ea-edge is-allocated" }, allocEdgeGroup);
      } else if ((aOpt && (bAlloc || bOpt)) || (bOpt && (aAlloc || aOpt))) {
        svgEl("path", { d: d, class: "ea-edge is-optional" }, edgeGroup);
      } else {
        svgEl("path", { d: d, class: "ea-edge" }, edgeGroup);
      }
    }

    // Layer 2: Nodes (draw small first, then notable, then keystone, then start on top)
    var nodeGroup = svgEl("g", { class: "ea-nodes" }, svg);
    var nodeEls = Object.create(null);
    var zOrder = { small: 0, notable: 1, keystone: 2, start: 3 };
    var orderedHashes = Object.keys(tree.nodes).sort(function (ha, hb) {
      return (zOrder[tree.nodes[ha].type] || 0) - (zOrder[tree.nodes[hb].type] || 0);
    });

    var instance = {
      container: container,
      tree: tree,
      version: fullData.version || "1.0.1.2.3",
      allocated: allocated,
      optional: optional,
      choices: choices,
      notes: notes,
      nodeEls: nodeEls,
      view: { x: bounds.minX, y: bounds.minY, w: bw, h: bh },
      defaultView: { x: bounds.minX, y: bounds.minY, w: bw, h: bh },
      svg: svg,
      viewport: viewport,
    };

    function applyView() {
      svg.setAttribute(
        "viewBox",
        instance.view.x.toFixed(1) + " " + instance.view.y.toFixed(1) + " " +
        instance.view.w.toFixed(1) + " " + instance.view.h.toFixed(1),
      );
    }

    function fitViewToContainer() {
      var rect = viewport.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var containerAspect = rect.width / rect.height;
      var treeAspect = bw / bh;
      var fitW = bw;
      var fitH = bh;
      if (containerAspect > treeAspect) {
        fitW = bh * containerAspect;
      } else {
        fitH = bw / containerAspect;
      }
      instance.defaultView = {
        x: cx - fitW / 2,
        y: cy - fitH / 2,
        w: fitW,
        h: fitH,
      };
      instance.view = {
        x: instance.defaultView.x,
        y: instance.defaultView.y,
        w: instance.defaultView.w,
        h: instance.defaultView.h,
      };
      applyView();
    }

    function zoomAt(factor, clientX, clientY) {
      var rect = viewport.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var relX = clientX !== undefined ? (clientX - rect.left) / rect.width : 0.5;
      var relY = clientY !== undefined ? (clientY - rect.top) / rect.height : 0.5;

      var minW = Math.max(260, instance.defaultView.w * 0.16);
      var maxW = instance.defaultView.w * 2.2;
      var newW = Math.min(maxW, Math.max(minW, instance.view.w * factor));
      var scale = newW / instance.view.w;
      var newH = instance.view.h * scale;

      instance.view.x += (instance.view.w - newW) * relX;
      instance.view.y += (instance.view.h - newH) * relY;
      instance.view.w = newW;
      instance.view.h = newH;
      applyView();
    }

    function focusNode(hash) {
      var node = tree.nodes[hash];
      if (!node) return;
      var targetW = Math.min(instance.defaultView.w * 0.55, Math.max(760, bw * 0.42));
      var rect = viewport.getBoundingClientRect();
      var aspect = rect.width && rect.height ? rect.width / rect.height : bw / bh;
      var targetH = targetW / aspect;
      instance.view = {
        x: node.x - targetW / 2,
        y: node.y - targetH / 2,
        w: targetW,
        h: targetH,
      };
      applyView();

      var el = nodeEls[hash];
      if (el) {
        el.classList.remove("is-pulse");
        // Force reflow so pulse restarts cleanly
        void el.getBoundingClientRect();
        el.classList.add("is-pulse");
        setTimeout(function () {
          el.classList.remove("is-pulse");
        }, 2500);
      }

      var anchor = getNodeScreenAnchor(instance, hash);
      showTooltip(instance, hash, anchor.x, anchor.y, true);
    }

    instance.fitView = fitViewToContainer;
    instance.focusNode = focusNode;

    // Build SVG node elements
    for (var ni = 0; ni < orderedHashes.length; ni++) {
      (function (hash) {
        var node = tree.nodes[hash];
        var isAlloc = allocated.has(hash);
        var isOpt = optional.has(hash);
        var r = NODE_RADIUS[node.type] || 24;
        var hasVariants = Array.isArray(node.variants) && node.variants.length > 0;
        var hasChoice = hasVariants && !!matchVariant(node, choices[hash]);

        var cls = "ea-node is-" + (isAlloc ? "allocated" : isOpt ? "optional" : "unallocated");
        var g = svgEl("g", {
          class: cls,
          transform: "translate(" + node.x + "," + node.y + ")",
          tabindex: "0",
          role: "button",
          "data-hash": hash,
          "aria-label": node.name + " (" + node.type + ", " + (isAlloc ? "allocated" : isOpt ? "optional" : "unallocated") + ")",
        }, nodeGroup);
        nodeEls[hash] = g;

        // Larger invisible hit target for easy hover/tap
        svgEl("circle", { r: r + 14, fill: "transparent" }, g);

        if (isOpt) {
          svgEl("circle", { r: r + 15, class: "ea-opt-halo" }, g);
        }

        // Glow backing for allocated nodes
        if (isAlloc && node.type !== "small") {
          svgEl("circle", {
            r: r + 8,
            fill: tree.accent,
            opacity: "0.22",
            filter: "url(#" + glowId + ")",
            "pointer-events": "none",
          }, g);
        }

        var fillColor = isAlloc ? "#1d1a16" : "#0e1018";
        var strokeColor = isAlloc ? tree.accent : isOpt ? tree.accent : "#5b647f";
        var coreFill = isAlloc ? tree.accent : isOpt ? "rgba(214,173,96,0.35)" : "#282e40";

        if (node.type === "start") {
          svgEl("circle", {
            r: r + 4,
            fill: "#0b0d14",
            stroke: "#d6ad60",
            "stroke-width": isAlloc ? "6" : "4",
          }, g);
          svgEl("polygon", {
            points: polygonPoints(0, 0, 4, r - 6, 0),
            fill: isAlloc ? tree.accent : "#2f3548",
            stroke: "#f6e7c4",
            "stroke-width": "3.5",
          }, g);
          svgEl("circle", { r: 10, fill: "#0a0c12", stroke: "#f6e7c4", "stroke-width": "2.5" }, g);
        } else if (node.type === "keystone") {
          svgEl("polygon", {
            points: starPoints(0, 0, 8, r + 9, r - 4, Math.PI / 8),
            fill: isAlloc ? "#211c14" : "#0f111a",
            stroke: strokeColor,
            "stroke-width": isAlloc ? "6" : "4",
            class: "ea-node-body",
          }, g);
          svgEl("polygon", {
            points: polygonPoints(0, 0, 8, r - 12, Math.PI / 8),
            fill: coreFill,
            stroke: isAlloc ? "#fff2d0" : "#3a4158",
            "stroke-width": "2.5",
          }, g);
          if (hasVariants) {
            svgEl("polygon", {
              points: polygonPoints(0, r + 9, 4, 10, 0),
              class: "ea-selector-pip" + (hasChoice ? " has-choice" : ""),
            }, g);
          }
        } else if (node.type === "notable") {
          svgEl("circle", {
            r: r,
            fill: fillColor,
            stroke: strokeColor,
            "stroke-width": isAlloc ? "6.5" : "4.5",
            class: "ea-node-body",
          }, g);
          svgEl("circle", {
            r: r - 12,
            fill: coreFill,
            stroke: isAlloc ? "#fff0cc" : "#3b4258",
            "stroke-width": "2.5",
          }, g);
          if (node.free) {
            svgEl("circle", {
              r: r + 8,
              fill: "none",
              stroke: "#5ad2c5",
              "stroke-width": "3",
              "stroke-dasharray": "10 8",
            }, g);
          }
          // 4 subtle cardinal brass pips
          for (var p = 0; p < 4; p++) {
            var pa = (Math.PI / 2) * p;
            svgEl("circle", {
              cx: Math.round(Math.cos(pa) * r),
              cy: Math.round(Math.sin(pa) * r),
              r: 4,
              fill: strokeColor,
            }, g);
          }
        } else {
          // small travel node
          svgEl("circle", {
            r: r,
            fill: fillColor,
            stroke: strokeColor,
            "stroke-width": isAlloc ? "5" : "3.5",
            class: "ea-node-body",
          }, g);
          svgEl("circle", {
            r: 10,
            fill: coreFill,
          }, g);
        }

        // Focus ring
        svgEl("circle", { r: r + 14, class: "ea-node-focus" }, g);

        // Node pointer / hover / keyboard events
        g.addEventListener("pointerenter", function (ev) {
          if (ev.pointerType === "touch") return;
          if (pinnedState && !(pinnedState.instance === instance && pinnedState.hash === hash)) return;
          showTooltip(instance, hash, ev.clientX, ev.clientY, false);
        });
        g.addEventListener("pointermove", function (ev) {
          if (ev.pointerType === "touch") return;
          if (pinnedState) return;
          positionTooltip(ev.clientX, ev.clientY);
        });
        g.addEventListener("pointerleave", function () {
          hideTooltip(false);
        });
        g.addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (wasDragged) return;
          if (pinnedState && pinnedState.instance === instance && pinnedState.hash === hash) {
            unpinTooltip();
          } else {
            showTooltip(instance, hash, ev.clientX, ev.clientY, true);
          }
        });
        g.addEventListener("focus", function () {
          var anchor = getNodeScreenAnchor(instance, hash);
          showTooltip(instance, hash, anchor.x, anchor.y, false);
        });
        g.addEventListener("blur", function () {
          hideTooltip(false);
        });
        g.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            var anchor = getNodeScreenAnchor(instance, hash);
            if (pinnedState && pinnedState.instance === instance && pinnedState.hash === hash) {
              unpinTooltip();
            } else {
              showTooltip(instance, hash, anchor.x, anchor.y, true);
            }
          }
        });
      })(orderedHashes[ni]);
    }

    viewport.appendChild(svg);
    container.appendChild(viewport);

    // Pan & Zoom state (mouse drag, touch drag, 2-finger pinch, cursor-anchored wheel zoom)
    var activePointers = new Map();
    var dragStart = null;
    var lastPinchDist = null;
    var wasDragged = false;

    viewport.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      wasDragged = false;

      if (activePointers.size === 1) {
        dragStart = {
          x: ev.clientX,
          y: ev.clientY,
          vx: instance.view.x,
          vy: instance.view.y,
        };
        lastPinchDist = null;
      } else if (activePointers.size === 2) {
        var pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        dragStart = null;
      }
    });

    viewport.addEventListener("pointermove", function (ev) {
      if (!activePointers.has(ev.pointerId)) return;
      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      if (activePointers.size === 2) {
        var pts = Array.from(activePointers.values());
        var dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (lastPinchDist && dist > 10) {
          var midX = (pts[0].x + pts[1].x) / 2;
          var midY = (pts[0].y + pts[1].y) / 2;
          zoomAt(lastPinchDist / dist, midX, midY);
          wasDragged = true;
        }
        lastPinchDist = dist;
        return;
      }

      if (!dragStart) return;
      var dx = ev.clientX - dragStart.x;
      var dy = ev.clientY - dragStart.y;
      if (!wasDragged && Math.hypot(dx, dy) > 4) {
        wasDragged = true;
        viewport.classList.add("is-dragging");
        hideTooltip(false);
        try {
          viewport.setPointerCapture(ev.pointerId);
        } catch (_err) {
          // Ignore capture errors on synthetic events.
        }
      }
      if (!wasDragged) return;

      var rect = viewport.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      instance.view.x = dragStart.vx - (dx / rect.width) * instance.view.w;
      instance.view.y = dragStart.vy - (dy / rect.height) * instance.view.h;
      applyView();
    });

    function endPointer(ev) {
      activePointers.delete(ev.pointerId);
      if (activePointers.size < 2) lastPinchDist = null;
      if (activePointers.size === 0) {
        dragStart = null;
        viewport.classList.remove("is-dragging");
        if (wasDragged) {
          setTimeout(function () {
            wasDragged = false;
          }, 0);
        }
      }
    }
    viewport.addEventListener("pointerup", endPointer);
    viewport.addEventListener("pointercancel", endPointer);

    viewport.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var factor = ev.deltaY < 0 ? 0.84 : 1.19;
      zoomAt(factor, ev.clientX, ev.clientY);
    }, { passive: false });

    btnZoomIn.addEventListener("click", function () {
      zoomAt(0.78);
    });
    btnZoomOut.addEventListener("click", function () {
      zoomAt(1.28);
    });
    btnReset.addEventListener("click", function () {
      fitViewToContainer();
      unpinTooltip();
    });

    // Footer legend
    var footer = htmlEl("div", "exile-atlas-footer");
    var legend = htmlEl("div", "exile-atlas-legend");

    function addLegend(swatchCls, label) {
      var item = htmlEl("span", "exile-atlas-legend-item");
      item.appendChild(htmlEl("span", "exile-atlas-swatch " + swatchCls));
      item.appendChild(document.createTextNode(label));
      legend.appendChild(item);
    }
    addLegend("exile-atlas-swatch--alloc", "Allocated");
    if (optCount > 0) addLegend("exile-atlas-swatch--opt", "Optional Swap");
    addLegend("exile-atlas-swatch--unalloc", "Unallocated");
    addLegend("exile-atlas-swatch--ks", "Keystone / Selector");

    footer.appendChild(legend);
    footer.appendChild(htmlEl("span", "exile-atlas-hint", "Drag to pan · Scroll to zoom · Click node to pin · PoE2 " + instance.version));
    container.appendChild(footer);

    // Collapsible Allocated List drawer
    var drawer = htmlEl("div", "exile-atlas-drawer");
    drawer.id = drawerId;
    drawer.hidden = true;

    function buildChip(hash, isOptionalChip, countOverride) {
      var node = tree.nodes[hash];
      var cls = "exile-atlas-chip" + (node.type === "keystone" ? " is-keystone" : "") + (isOptionalChip ? " is-optional" : "");
      var chip = htmlEl("button", cls, "");
      chip.type = "button";
      chip.appendChild(htmlEl("span", "", node.name));
      var chosenV = choices[hash] ? matchVariant(node, choices[hash]) : null;
      if (chosenV) {
        chip.appendChild(htmlEl("span", "exile-atlas-chip-choice", "→ " + shortVariantLabel(chosenV)));
      }
      if (countOverride && countOverride > 1) {
        chip.appendChild(htmlEl("span", "exile-atlas-chip-count", "×" + countOverride));
      }
      chip.addEventListener("click", function () {
        focusNode(hash);
      });
      return chip;
    }

    var keystones = [];
    var notables = [];
    var freeNodes = [];
    var smallGrouped = Object.create(null);

    allocated.forEach(function (h) {
      var n = tree.nodes[h];
      if (!n || n.type === "start") return;
      if (n.free) {
        freeNodes.push(h);
      } else if (n.type === "keystone") {
        keystones.push(h);
      } else if (n.type === "notable") {
        notables.push(h);
      } else {
        if (!smallGrouped[n.name]) smallGrouped[n.name] = [];
        smallGrouped[n.name].push(h);
      }
    });

    function sortByName(a, b) {
      return tree.nodes[a].name.localeCompare(tree.nodes[b].name);
    }
    keystones.sort(sortByName);
    notables.sort(sortByName);
    freeNodes.sort(sortByName);

    function appendGroup(label, items, isOptGroup) {
      if (!items.length) return;
      var group = htmlEl("div", "exile-atlas-drawer-group");
      group.appendChild(htmlEl("h4", "exile-atlas-drawer-label", label));
      var ul = htmlEl("ul", "exile-atlas-list");
      for (var i = 0; i < items.length; i++) {
        var li = document.createElement("li");
        var entry = items[i];
        li.appendChild(buildChip(entry.hash, isOptGroup, entry.count));
        ul.appendChild(li);
      }
      group.appendChild(ul);
      drawer.appendChild(group);
    }

    appendGroup("Keystones (" + keystones.length + ")", keystones.map(function (h) { return { hash: h }; }), false);
    appendGroup("Notables (" + notables.length + ")", notables.map(function (h) { return { hash: h }; }), false);
    appendGroup("Free Bonus Nodes (" + freeNodes.length + ")", freeNodes.map(function (h) { return { hash: h }; }), false);

    var smallNames = Object.keys(smallGrouped).sort();
    var smallTotal = 0;
    var smallItems = smallNames.map(function (nm) {
      smallTotal += smallGrouped[nm].length;
      return { hash: smallGrouped[nm][0], count: smallGrouped[nm].length };
    });
    appendGroup("Small Travel Nodes (" + smallTotal + ")", smallItems, false);

    var optHashes = [];
    optional.forEach(function (h) { optHashes.push(h); });
    optHashes.sort(sortByName);
    appendGroup("Optional Swaps (" + optHashes.length + ")", optHashes.map(function (h) { return { hash: h }; }), true);

    if (drawer.childNodes.length === 0) {
      drawer.appendChild(htmlEl("p", "exile-atlas-drawer-label", "No allocated nodes specified yet."));
    }

    container.appendChild(drawer);

    btnList.addEventListener("click", function () {
      var open = drawer.hidden;
      drawer.hidden = !open;
      btnList.setAttribute("aria-expanded", open ? "true" : "false");
      btnList.textContent = open ? "Hide Allocated List" : "Show Allocated List";
    });

    // Fit view cleanly to current container aspect ratio
    fitViewToContainer();
    container._exileAtlasInstance = instance;
    return instance;
  }

  function mount(el, opts) {
    if (!el) return Promise.resolve(null);
    var options = opts || {};
    if (!el.classList.contains("exile-atlas-tree")) {
      el.classList.add("exile-atlas-tree");
    }
    if (!el.childNodes.length) {
      var loading = htmlEl("div", "exile-atlas-viewport");
      loading.appendChild(htmlEl("div", "exile-atlas-status", "Loading Atlas tree…"));
      el.appendChild(loading);
    }
    return loadData(options.dataUrl).then(function (data) {
      return renderInstance(el, data, options);
    }).catch(function (err) {
      el.textContent = "";
      var vp = htmlEl("div", "exile-atlas-viewport");
      vp.appendChild(htmlEl("div", "exile-atlas-status is-error", err && err.message ? err.message : "Failed to load Atlas tree."));
      el.appendChild(vp);
      return null;
    });
  }

  function hydrateTabs() {
    var groups = document.querySelectorAll(".exile-atlas-tabs");
    for (var i = 0; i < groups.length; i++) {
      var wrapper = groups[i];
      if (wrapper.getAttribute("data-ea-tabs-ready") === "true") continue;

      var panels = [];
      for (var c = 0; c < wrapper.children.length; c++) {
        if (wrapper.children[c].classList && wrapper.children[c].classList.contains("exile-atlas-tree")) {
          panels.push(wrapper.children[c]);
        }
      }
      if (panels.length < 2) continue;

      wrapper.setAttribute("data-ea-tabs-ready", "true");
      var tablist = htmlEl("div", "exile-atlas-tablist");
      tablist.setAttribute("role", "tablist");
      var buttons = [];

      var groupId = "ea-tabs-" + (++instanceSeq);

      function activate(index) {
        unpinTooltip();
        for (var j = 0; j < panels.length; j++) {
          var isSelected = j === index;
          panels[j].hidden = !isSelected;
          buttons[j].setAttribute("aria-selected", isSelected ? "true" : "false");
          buttons[j].setAttribute("tabindex", isSelected ? "0" : "-1");
          if (isSelected && panels[j]._exileAtlasInstance && panels[j]._exileAtlasInstance.fitView) {
            panels[j]._exileAtlasInstance.fitView();
          }
        }
      }

      for (var p = 0; p < panels.length; p++) {
        (function (idx, panel) {
          var panelId = panel.id || (groupId + "-panel-" + idx);
          var tabId = groupId + "-tab-" + idx;
          panel.id = panelId;
          panel.setAttribute("role", "tabpanel");
          panel.setAttribute("aria-labelledby", tabId);

          var label =
            panel.getAttribute("data-tab-label") ||
            panel.getAttribute("data-title") ||
            (panel.getAttribute("data-tree") || "Tree");
          var hasCustomLabel = !!(panel.getAttribute("data-tab-label") || panel.getAttribute("data-title"));

          var btn = htmlEl("button", "exile-atlas-tab", "");
          btn.type = "button";
          btn.id = tabId;
          btn.setAttribute("role", "tab");
          btn.setAttribute("aria-controls", panelId);
          btn.appendChild(htmlEl("span", "exile-atlas-tab-dot"));
          var labelSpan = htmlEl("span", "", label);
          btn.appendChild(labelSpan);
          var countSpan = htmlEl("span", "exile-atlas-tab-count", "");
          btn.appendChild(countSpan);

          btn.addEventListener("click", function () {
            activate(idx);
          });
          btn.addEventListener("keydown", function (ev) {
            if (ev.key === "ArrowRight") {
              ev.preventDefault();
              var next = (idx + 1) % buttons.length;
              activate(next);
              buttons[next].focus();
            } else if (ev.key === "ArrowLeft") {
              ev.preventDefault();
              var prev = (idx - 1 + buttons.length) % buttons.length;
              activate(prev);
              buttons[prev].focus();
            }
          });

          buttons.push(btn);
          tablist.appendChild(btn);

          // Store updater so once hydrated the tab picks up the exact accent & point count.
          panel._eaUpdateTab = function (inst) {
            if (!inst) return;
            if (!hasCustomLabel && inst.tree.label) {
              labelSpan.textContent = inst.tree.label;
            }
            btn.style.setProperty("--tab-accent", inst.tree.accent);
            var used = panel.getAttribute("data-points-used");
            var max = panel.getAttribute("data-points-max");
            if (used !== null && max !== null) {
              countSpan.textContent = used + "/" + max;
            }
          };
        })(p, panels[p]);
      }

      wrapper.insertBefore(tablist, wrapper.firstChild);
      activate(0);
    }
  }

  function hydrateAll() {
    hydrateTabs();
    var els = document.querySelectorAll(".exile-atlas-tree");
    var promises = [];
    for (var i = 0; i < els.length; i++) {
      (function (el) {
        if (el.getAttribute("data-ea-mounted") === "true") return;
        el.setAttribute("data-ea-mounted", "true");
        promises.push(
          mount(el).then(function (inst) {
            if (el._eaUpdateTab) el._eaUpdateTab(inst);
            return inst;
          }),
        );
      })(els[i]);
    }
    return Promise.all(promises);
  }

  window.ExileAtlasTree = {
    DATA_URL: DATA_URL,
    mount: mount,
    hydrateAll: hydrateAll,
    hydrateTabs: hydrateTabs,
    clearCache: function () {
      dataPromise = null;
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hydrateAll);
  } else {
    hydrateAll();
  }
})();
