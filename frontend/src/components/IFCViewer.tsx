// @ts-nocheck
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Student, Submission } from "../lib/api";

/** ----------------------------- Config ----------------------------- */

const STORAGE_KEY = "constructionMethodsByGuid";
const PROPERTY_PREFS_KEY = "ifcViewerVisiblePropertyNames";
const SLICER_PLANE_ID = "ifcViewerSlicePlane";
const DEFAULT_VISIBLE_PROPERTY_NAMES = [
  "Area",
  "GrossArea",
  "NetArea",
  "Volume",
  "GrossVolume",
  "NetVolume",
  "Width",
  "Height",
  "Length",
  "Construction Method",
  "ConstructionMethod",
  "IsLoadBearing",
  "LoadBearing",
];

const ENDPOINTS = {
  model: {
    upload: "/model/upload",
    files: "/model/files",
    download: (name: string) => `/model/download/${encodeURIComponent(name)}`,
  },
};

/** ----------------------------- Utilities ----------------------------- */

function safeJsonParse(str: string, fallback: unknown) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

async function fetchJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function resolveGuid(entity: any, viewer: any) {
  if (!entity) return null;
  return (
    entity.ifcGuid ||
    entity.guid ||
    entity.GUID ||
    entity.id ||
    viewer?.metaScene?.getEntityGUID?.(entity.id) ||
    null
  );
}

function extractPsets(metaObject: any) {
  const out = [];
  const psets = metaObject?.propertySets;

  if (Array.isArray(psets)) {
    for (const set of psets) {
      const psetName = set?.name ?? set?.id ?? "UnnamedPset";
      const propsArr = Array.isArray(set?.properties) ? set.properties : [];
      for (const prop of propsArr) {
        if (!prop) continue;
        out.push({
          pset: psetName,
          name: prop.name ?? prop.property ?? "?",
          type: prop.type ?? prop.valueType ?? "",
          value: prop.value ?? prop.Value ?? prop.val ?? "",
        });
      }
    }
    return out;
  }

  if (psets && typeof psets === "object") {
    for (const [psetName, pset] of Object.entries(psets)) {
      if (Array.isArray(pset)) {
        for (const prop of pset) {
          if (!prop) continue;
          out.push({
            pset: psetName,
            name: prop.name ?? prop.property ?? "?",
            type: prop.type ?? prop.valueType ?? "",
            value: prop.value ?? prop.val ?? "",
          });
        }
      } else if (pset && typeof pset === "object") {
        for (const [key, val] of Object.entries(pset)) {
          out.push({
            pset: psetName,
            name: key,
            type: val?.type ?? val?.valueType ?? "",
            value: (val && (val.value ?? val.Value ?? val.val)) ?? val ?? "",
          });
        }
      }
    }
  }

  return out;
}

function normalizePropName(name: string) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function formatPropValue(value: any) {
  if (value == null || value === "") return "-";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(3);
  }
  if (Array.isArray(value)) return value.map(formatPropValue).join(", ");
  if (typeof value === "object") {
    const nested =
      value.value ??
      value.Value ??
      value.wrappedValue ??
      value.nominalValue ??
      value.NominalValue;
    if (nested !== undefined && nested !== value) return formatPropValue(nested);
    return JSON.stringify(value);
  }
  return String(value);
}

function extractMetaAttributes(metaObject: any) {
  const attrs = [];
  const skip = new Set(["propertySets", "children", "parent", "id", "name", "type"]);
  for (const [name, value] of Object.entries(metaObject || {})) {
    if (skip.has(name) || value == null || typeof value === "object") continue;
    attrs.push({
      pset: "Attributes",
      name,
      type: typeof value,
      value,
    });
  }
  return attrs;
}

function getEntityAabb(entity: any, viewer: any, objectId: string) {
  const aabb =
    entity?.aabb ||
    entity?._aabb ||
    viewer?.scene?.objects?.[objectId]?.aabb ||
    null;
  if (!Array.isArray(aabb) && !ArrayBuffer.isView(aabb)) return null;
  const values = Array.from(aabb).map(Number);
  if (
    values.length < 6 ||
    !values.every((n) => Number.isFinite(n)) ||
    values[0] > values[3] ||
    values[1] > values[4] ||
    values[2] > values[5]
  ) {
    return null;
  }
  return values;
}

function deriveBoundsMeasurements(aabb: number[] | null) {
  if (!aabb) return [];
  const width = Math.abs(aabb[3] - aabb[0]);
  const length = Math.abs(aabb[4] - aabb[1]);
  const height = Math.abs(aabb[5] - aabb[2]);
  const volume = width * length * height;
  return [
    { pset: "Bounds", name: "Width", type: "derived", value: width },
    { pset: "Bounds", name: "Length", type: "derived", value: length },
    { pset: "Bounds", name: "Height", type: "derived", value: height },
    { pset: "Bounds", name: "Volume", type: "derived", value: volume },
  ];
}

function uniqueProps(props: any[]) {
  const seen = new Set();
  return props.filter((prop) => {
    const key = `${prop.pset}|${prop.name}|${formatPropValue(prop.value)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** ----------------------------- Props ----------------------------- */

export interface IFCViewerProps {
  /**
   * When provided, the viewer immediately fetches and loads this IFC URL.
   * Pass `api.submissionIfcUrl(studentId, subId)` to load a submission.
   * Changing the URL loads a new model.
   */
  ifcUrl?: string;
  /**
   * XKT URL – preferred over ifcUrl when both are provided.
   * The backend converts IFC→XKT on first request and caches the result.
   * Use `api.submissionXktUrl(studentId, subId)` to load a submission.
   */
  xktUrl?: string;
  /**
   * Compact mode: hides the toolbar and submission picker.
   * Use when embedding the viewer alongside other UI (e.g. grading panel).
   */
  compact?: boolean;
  style?: React.CSSProperties;
  className?: string;
}

/** ----------------------------- Component ----------------------------- */

export function IFCViewer({
  ifcUrl,
  xktUrl,
  compact = false,
  style,
  className,
}: IFCViewerProps = {}) {
  /** ---------- DOM refs ---------- */
  const canvasRef = useRef<any>(null);
  const navCubeRef = useRef<any>(null);
  const treeViewRef = useRef<any>(null);

  /** ---------- xeokit refs ---------- */
  const viewerRef = useRef<any>(null);
  const ifcLoaderRef = useRef<any>(null);
  const xktLoaderRef = useRef<any>(null); // XKTLoaderPlugin instance
  const webIfcApiRef = useRef<any>(null);
  const objectsKdRef = useRef<any>(null);
  const sectionPlanesPluginRef = useRef<any>(null);
  const slicePlaneIdRef = useRef<string | null>(null);
  // Lazy tree: store the class at init time, create the plugin only when needed
  const treeViewPluginRef = useRef<any>(null);
  const TreeViewPluginClassRef = useRef<any>(null);

  /** ---------- hover/selection refs ---------- */
  const hoveredIdRef = useRef<any>(null);
  const selectedIdRef = useRef<any>(null);
  const hiddenIdsRef = useRef<Set<string>>(new Set());

  /** ---------- guid -> objectId index ---------- */
  const guidIndexRef = useRef<Record<string, string>>({});

  /** ---------- UI state ---------- */
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [selected, setSelected] = useState("");
  const [loaded, setLoaded] = useState(false);

  // In compact mode the tree starts closed (overlay-style)
  const [treeOpen, setTreeOpen] = useState(!compact);

  /** ---------- Viewer-ready flag (set after xeokit init) ---------- */
  const [viewerReady, setViewerReady] = useState(false);

  /** ---------- Submission picker state ---------- */
  const [subStudents, setSubStudents] = useState<Student[]>([]);
  const [subStudentId, setSubStudentId] = useState<number | null>(null);
  const [studentSubs, setStudentSubs] = useState<Submission[]>([]);
  const [subId, setSubId] = useState<number | null>(null);

  /** ---------- Inspector state ---------- */
  const [active, setActive] = useState(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [propertySettingsOpen, setPropertySettingsOpen] = useState(false);
  const [visiblePropertyNames, setVisiblePropertyNames] = useState<string[]>(() => {
    const stored = safeJsonParse(localStorage.getItem(PROPERTY_PREFS_KEY) || "null", null);
    if (Array.isArray(stored) && stored.every((v) => typeof v === "string")) {
      return stored;
    }
    return DEFAULT_VISIBLE_PROPERTY_NAMES;
  });
  const [hiddenCount, setHiddenCount] = useState(0);
  const [slicerActive, setSlicerActive] = useState(false);
  const [sliceAxis, setSliceAxis] = useState<"x" | "y" | "z">("z");
  const [slicePercent, setSlicePercent] = useState(50);

  /** -------------------- Prop-driven URL loading -------------------- */

  useEffect(() => {
    // When xktUrl is also set, skip — XKT loader handles loading and falls back to IFC on error.
    if (!ifcUrl || !viewerReady || xktUrl) return;
    loadIfcFromUrl(ifcUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ifcUrl, xktUrl, viewerReady]);

  useEffect(() => {
    if (!xktUrl || !viewerReady) return;
    loadXktFromUrl(xktUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [xktUrl, viewerReady]);

  /** -------------------- Viewer flags helpers -------------------- */

  function setSelectedById(id: string, on: boolean) {
    const viewer = viewerRef.current;
    if (!viewer || !id) return;
    const ent = viewer.scene.objects[id];
    if (ent) ent.selected = !!on;
  }

  function clearCurrentSelection() {
    if (selectedIdRef.current) {
      setSelectedById(selectedIdRef.current, false);
      selectedIdRef.current = null;
    }
    setActive(null);
  }

  function hideObjectById(id: string) {
    const viewer = viewerRef.current;
    if (!viewer || !id) return;
    const ent = viewer.scene.objects[id];
    if (!ent) return;

    ent.visible = false;
    ent.selected = false;
    hiddenIdsRef.current.add(id);
    setHiddenCount(hiddenIdsRef.current.size);
    clearCurrentSelection();
    setMsg(`Hidden: ${ent.name || id}`);
  }

  function hideSelectedObject() {
    const id = active?.objectId || selectedIdRef.current;
    if (!id) return;
    hideObjectById(id);
  }

  function showAllHiddenObjects() {
    const viewer = viewerRef.current;
    if (!viewer) return;

    for (const id of hiddenIdsRef.current) {
      const ent = viewer.scene.objects[id];
      if (ent) ent.visible = true;
    }

    hiddenIdsRef.current.clear();
    setHiddenCount(0);
    setMsg("All hidden elements shown");
  }

  function resetInteractionState() {
    const viewer = viewerRef.current;
    if (viewer) {
      for (const id of hiddenIdsRef.current) {
        const ent = viewer.scene.objects[id];
        if (ent) ent.visible = true;
      }
      if (selectedIdRef.current) {
        setSelectedById(selectedIdRef.current, false);
      }
    }

    hiddenIdsRef.current.clear();
    hoveredIdRef.current = null;
    selectedIdRef.current = null;
    clearSlicer(true);
    setHiddenCount(0);
    setActive(null);
  }

  function isValidAabb(aabb: any) {
    return (
      Array.isArray(aabb) &&
      aabb.length >= 6 &&
      aabb.every((n) => Number.isFinite(n)) &&
      aabb[0] <= aabb[3] &&
      aabb[1] <= aabb[4] &&
      aabb[2] <= aabb[5]
    );
  }

  function getModelAabb() {
    const viewer = viewerRef.current;
    if (!viewer) return null;

    const sceneAabb = Array.from(viewer.scene?.aabb || []);
    if (isValidAabb(sceneAabb)) return sceneAabb;

    let out = null;
    for (const model of Object.values(viewer.scene.models || {}) as any[]) {
      const aabb = Array.from(model?.aabb || []);
      if (!isValidAabb(aabb)) continue;
      if (!out) {
        out = aabb;
      } else {
        out[0] = Math.min(out[0], aabb[0]);
        out[1] = Math.min(out[1], aabb[1]);
        out[2] = Math.min(out[2], aabb[2]);
        out[3] = Math.max(out[3], aabb[3]);
        out[4] = Math.max(out[4], aabb[4]);
        out[5] = Math.max(out[5], aabb[5]);
      }
    }
    return out;
  }

  function getSliceDir(axis = sliceAxis) {
    if (axis === "x") return [1, 0, 0];
    if (axis === "y") return [0, 1, 0];
    return [0, 0, 1];
  }

  function getSlicePos(axis = sliceAxis, percent = slicePercent) {
    const aabb = getModelAabb();
    if (!aabb) return null;

    const axisIndex = axis === "x" ? 0 : axis === "y" ? 1 : 2;
    const min = aabb[axisIndex];
    const max = aabb[axisIndex + 3];
    const center = [
      (aabb[0] + aabb[3]) / 2,
      (aabb[1] + aabb[4]) / 2,
      (aabb[2] + aabb[5]) / 2,
    ];

    center[axisIndex] = min + (max - min) * (percent / 100);
    return center;
  }

  function ensureSlicePlane(axis = sliceAxis, percent = slicePercent) {
    const sectionPlanes = sectionPlanesPluginRef.current;
    if (!sectionPlanes) return null;

    const pos = getSlicePos(axis, percent);
    if (!pos) {
      setMsg("Load a model before enabling the slicer");
      return null;
    }

    const dir = getSliceDir(axis);
    const planeId = slicePlaneIdRef.current || SLICER_PLANE_ID;
    let plane = sectionPlanes.sectionPlanes?.[planeId];

    if (!plane) {
      plane = sectionPlanes.createSectionPlane({
        id: planeId,
        pos,
        dir,
        active: true,
      });
      slicePlaneIdRef.current = plane.id || planeId;
    } else {
      plane.pos = pos;
      plane.dir = dir;
      plane.active = true;
    }

    sectionPlanes.showControl?.(slicePlaneIdRef.current);
    return plane;
  }

  function setSlicerEnabled(on: boolean) {
    if (on) {
      const plane = ensureSlicePlane();
      if (!plane) return;
      setSlicerActive(true);
      setMsg("Slicer enabled");
      return;
    }

    const sectionPlanes = sectionPlanesPluginRef.current;
    const plane = sectionPlanes?.sectionPlanes?.[slicePlaneIdRef.current];
    if (plane) plane.active = false;
    sectionPlanes?.hideControl?.();
    setSlicerActive(false);
    setMsg("Slicer disabled");
  }

  function updateSlicer(axis = sliceAxis, percent = slicePercent) {
    if (!slicerActive) return;
    ensureSlicePlane(axis, percent);
  }

  function changeSliceAxis(axis: "x" | "y" | "z") {
    setSliceAxis(axis);
    updateSlicer(axis, slicePercent);
  }

  function changeSlicePercent(percent: number) {
    setSlicePercent(percent);
    updateSlicer(sliceAxis, percent);
  }

  function flipSlicer() {
    const sectionPlanes = sectionPlanesPluginRef.current;
    const plane = sectionPlanes?.sectionPlanes?.[slicePlaneIdRef.current];
    if (!plane) return;
    plane.dir = plane.dir.map((n: number) => -n);
    setMsg("Slicer flipped");
  }

  function clearSlicer(silent = false) {
    const sectionPlanes = sectionPlanesPluginRef.current;
    if (slicePlaneIdRef.current) {
      sectionPlanes?.destroySectionPlane?.(slicePlaneIdRef.current);
    }
    sectionPlanes?.hideControl?.();
    slicePlaneIdRef.current = null;
    setSlicerActive(false);
    if (!silent) setMsg("Slicer cleared");
  }

  /** -------------------- Color application -------------------- */

  function applyColorForObjectId(objectId: string, method: string) {
    const viewer = viewerRef.current;
    if (!viewer || !objectId) return;
    const entity = viewer.scene.objects[objectId];
    if (!entity) return;

    entity.colorize = col || null;
  }

  function applyColorForGuid(guid: string, method: string) {
    if (!guid) return;
    const objectId = guidIndexRef.current[guid] || guid;
  }

  function clearAllColors() {
    const viewer = viewerRef.current;
    if (!viewer) return;
    Object.values(viewer.scene.objects).forEach((obj) => (obj.colorize = null));
  }

  function reapplyAllColors() {
    const viewer = viewerRef.current;
    if (!viewer) return;
    clearAllColors();
  }

  /**
   * Create the TreeViewPlugin the first time it is actually needed.
   * Safe to call multiple times — returns immediately if already created.
   */
  function ensureTreePlugin() {
    if (treeViewPluginRef.current) return;
    const TVP = TreeViewPluginClassRef.current;
    const viewer = viewerRef.current;
    const tree = treeViewRef.current;
    if (!TVP || !viewer || !tree) return;
    treeViewPluginRef.current = new TVP(viewer, {
      containerElement: tree,
      autoExpandDepth: 0,
      hierarchy: "storeys",
    });
  }

  /** -------------------- Submission picker helpers -------------------- */

  useEffect(() => {
    api
      .students()
      .then(setSubStudents)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (subStudentId == null) {
      setStudentSubs([]);
      setSubId(null);
      return;
    }
    api
      .studentSubmissions(subStudentId)
      .then((subs) => {
        const withIfc = subs.filter((s) => s.ifc_path);
        setStudentSubs(withIfc);
        setSubId(withIfc[0]?.id ?? null);
      })
      .catch(() => {});
  }, [subStudentId]);

  async function loadIfcFromSubmission() {
  if (subStudentId == null || subId == null) return;

  const xkt = api.submissionXktUrl(subStudentId, subId);
  await loadXktFromUrl(xkt);
}

  /** -------------------- Load XKT from URL (fast path) -------------------- */

  async function loadXktFromUrl(url: string) {
    const viewer = viewerRef.current;
    const xktLoader = xktLoaderRef.current;
    if (!viewer || !xktLoader) return;

    setBusy(true);
    setMsg("Loading XKT…");

    const filename =
      url
        .split(/[\/\\]/)
        .pop()
        ?.split("?")[0] || "model.xkt";

    try {
      const testRes = await fetch(url, { method: "GET" });

      if (!testRes.ok) {
        const errorText = await testRes.text().catch(() => "");
        console.error("XKT backend error:", testRes.status, errorText);

        if (ifcUrl) {
          setMsg(`XKT unavailable (${testRes.status}) — falling back to IFC…`);
          await loadIfcFromUrl(ifcUrl);
          return;
        }

        throw new Error(`XKT request failed: ${testRes.status}`);
      }

      const buffer = await testRes.arrayBuffer();

      resetInteractionState();
      Object.values(viewer.scene.models as Record<string, any>).forEach(
        (m: any) => m.destroy?.(),
      );

      if (!compact) ensureTreePlugin();

      const model = xktLoader.load({
        id: "model_" + Date.now(),
        xkt: buffer,
        edges: false,
      });

      model.on("loaded", () => {
        rebuildGuidIndex();
        syncAssignmentsFromServer().finally(() => {
          viewer.cameraFlight.flyTo(model);
          setLoaded(true);
          setMsg(`Loaded: ${filename}`);
          setBusy(false);
        });
      });

      model.on("error", (e: any) => {
        console.error("XKT load error:", e);
        setMsg(e?.message || "XKT load failed");
        setBusy(false);
      });
    } catch (e: any) {
      console.error("XKT fetch/load failed:", e);

      if (ifcUrl) {
        setMsg("XKT failed — falling back to IFC…");
        await loadIfcFromUrl(ifcUrl);
        return;
      }

      setMsg(e?.message || "XKT load failed");
      setBusy(false);
    }
  }

  /** -------------------- Load IFC from URL -------------------- */

  async function loadIfcFromUrl(url: string) {
    const viewer = viewerRef.current;
    const ifcLoader = ifcLoaderRef.current;
    if (!viewer || !ifcLoader) return;

    setBusy(true);
    setMsg("Loading…");
    const filename = url.split(/[/\\]/).pop()?.split("?")[0] || "model.ifc";

    // Destroy previously loaded models so memory is freed
    resetInteractionState();
    Object.values(viewer.scene.models as Record<string, any>).forEach(
      (m: any) => m.destroy?.(),
    );

    try {
      // Create tree plugin before load() to avoid "Model already added" warning.
      if (!compact) ensureTreePlugin();

      // Pass src directly — xeokit fetches it internally, no double-buffer in JS
      const model = await ifcLoader.load({
        id: "model_" + Date.now(),
        src: url,
        excludeTypes: ["IfcSpace"],
        edges: false,
      });
      model.on("loaded", () => {
        rebuildGuidIndex();
        syncAssignmentsFromServer().finally(() => {
          viewer.cameraFlight.flyTo(model);
          setLoaded(true);
          setMsg(`Loaded: ${filename}`);
          setBusy(false);
        });
      });
      model.on("error", (e: any) => {
        setMsg(e?.message || "Load failed");
        setBusy(false);
      });
    } catch (e: any) {
      setMsg(e?.message || "Load failed");
      setBusy(false);
    }
  }

  /** -------------------- Backend: files -------------------- */

  async function postFile(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(ENDPOINTS.model.upload, {
      method: "POST",
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `Upload failed: ${res.status}`);
    return data;
  }

  async function fetchFiles() {
    const { res, data } = await fetchJson(ENDPOINTS.model.files, undefined);
    if (res.ok) setFiles(Array.isArray(data) ? data : []);
  }

  function downloadUrl(name: string) {
    return ENDPOINTS.model.download(name);
  }

  /** -------------------- Backend: methods sync -------------------- */

  async function syncAssignmentsFromServer() {
    // Stub — implement server-side construction-method sync here when needed
  }

  /** -------------------- Load IFC -------------------- */

  function rebuildGuidIndex() {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const idx: Record<string, string> = {};
    for (const [objectId, entity] of Object.entries(viewer.scene.objects) as [
      string,
      any,
    ][]) {
      const guid =
        entity.ifcGuid ||
        entity.guid ||
        viewer.metaScene?.getEntityGUID?.(entity.id) ||
        null;
      if (guid) idx[guid] = objectId;
    }
    guidIndexRef.current = idx;
  }

  async function loadIfcFromArrayBuffer(buffer: ArrayBuffer) {
    const viewer = viewerRef.current;
    const ifcLoader = ifcLoaderRef.current;
    if (!viewer || !ifcLoader) return;

    // Destroy previously loaded models
    resetInteractionState();
    Object.values(viewer.scene.models as Record<string, any>).forEach(
      (m: any) => m.destroy?.(),
    );

    // Create tree plugin before load() to avoid "Model already added" warning.
    if (!compact) ensureTreePlugin();

    const modelId = "model_" + Date.now();
    const model = await ifcLoader.load({
      id: modelId,
      ifc: buffer,
      arrayBuffer: true,
      excludeTypes: ["IfcSpace"],
      edges: false,
    });

    model.on("loaded", () => {
      clearAllColors();
      rebuildGuidIndex();
      syncAssignmentsFromServer().finally(() => {
        viewer.cameraFlight.flyTo(model);
      });
    });
  }

  async function loadIfcFromServer(name: string) {
    await loadIfcFromUrl(downloadUrl(name));
  }

  /** -------------------- UI handlers -------------------- */

  async function onPickLocal(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMsg("Loading local file…");
    try {
      const buf = await file.arrayBuffer();
      await loadIfcFromArrayBuffer(buf);
      setLoaded(true);
      setMsg(`Loaded: ${file.name}`);
    } catch (err) {
      setMsg((err as any)?.message || "Load failed");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.ifc$/i.test(file.name)) {
      setMsg("Only .ifc files allowed");
      return;
    }
    setBusy(true);
    setMsg("Uploading…");
    try {
      const r = await postFile(file);
      setMsg(`Uploaded: ${r.filename}`);
      await fetchFiles();
      setSelected(r.filename);
    } catch (err) {
      setMsg(`Upload failed: ${err?.message || "unknown error"}`);
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  /** -------------------- Init xeokit -------------------- */

  useEffect(() => {
    let destroyed = false;
    let removeClick = null;
    let removeHover = null;

    (async () => {
      const canvas = canvasRef.current;
      const nav = navCubeRef.current;
      const tree = treeViewRef.current;
      if (!canvas || !nav || !tree) return;

      const [xeokit, WebIFC] = await Promise.all([
        import("https://cdn.jsdelivr.net/npm/@xeokit/xeokit-sdk@latest/dist/xeokit-sdk.min.es.js"),
        import("https://cdn.jsdelivr.net/npm/web-ifc@0.0.51/web-ifc-api.js"),
      ]);

      if (destroyed) return;

      const {
        Viewer,
        WebIFCLoaderPlugin,
        XKTLoaderPlugin,
        NavCubePlugin,
        TreeViewPlugin,
        SectionPlanesPlugin,
        ObjectsKdTree3,
        MarqueePicker,
        MarqueePickerMouseControl,
      } = xeokit;

      const viewer = new Viewer({
        canvasId: canvas.id,
        transparent: true,
        dtxEnabled: true,
      });

      viewer.camera.eye = [-3.933, 2.855, 27.018];
      viewer.camera.look = [4.4, 3.724, 8.899];
      viewer.camera.up = [-0.018, 0.999, 0.039];

      viewerRef.current = viewer;

      new NavCubePlugin(viewer, {
        canvasId: nav.id,
        visible: true,
        size: 200,
        alignment: "bottomRight",
        bottomMargin: 80,
        rightMargin: 10,
      });

      sectionPlanesPluginRef.current = new SectionPlanesPlugin(viewer, {
        overviewVisible: false,
      });

      // Store the class reference — the plugin is created lazily (see ensureTreePlugin)
      TreeViewPluginClassRef.current = TreeViewPlugin;

      const objectsKdTree3 = new ObjectsKdTree3({ viewer });
      objectsKdRef.current = objectsKdTree3;

      const marqueePicker = new MarqueePicker({ viewer, objectsKdTree3 });
      new MarqueePickerMouseControl({ marqueePicker }).setActive(true);

      const IfcAPI = new WebIFC.IfcAPI();
      await IfcAPI.SetWasmPath("https://cdn.jsdelivr.net/npm/web-ifc@0.0.51/");
      await IfcAPI.Init();
      webIfcApiRef.current = IfcAPI;

      class MyDataSource {
        getIFC(src, ok, error) {
          fetch(src)
            .then((r) => {
              if (!r.ok) throw new Error(`GET ${src} → ${r.status}`);
              return r.arrayBuffer();
            })
            .then((ab) => ok(ab))
            .catch((e) => error(e?.message || String(e)));
        }
      }

      const ifcLoader = new WebIFCLoaderPlugin(viewer, {
        WebIFC,
        IfcAPI,
        dataSource: new MyDataSource(),
      });
      ifcLoaderRef.current = ifcLoader;

      // XKT loader — lightweight, no WebIFC API needed
      const xktLoader = new XKTLoaderPlugin(viewer);
      xktLoaderRef.current = xktLoader;

      /** ---------- Click picking ---------- */
      function handleClick(ev) {
        const rect = canvas.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        const hit = viewer.scene.pick({ canvasPos: [x, y] });
        if (!hit?.entity) return;

        const entity = hit.entity;
        const objectId = entity.id;

        if (selectedIdRef.current && selectedIdRef.current !== objectId) {
          setSelectedById(selectedIdRef.current, false);
        }
        selectedIdRef.current = objectId;
        setSelectedById(objectId, true);

        if (hoveredIdRef.current === objectId) {
          //setHighlightedById(objectId, false);
          hoveredIdRef.current = null;
        }

        const metaObject = viewer.metaScene?.metaObjects?.[objectId] || null;
        const name = metaObject?.name || entity.name || "(unnamed)";
        const type = metaObject?.type || entity.type || "IFC:?";
        const guid = resolveGuid(entity, viewer) || objectId;
        const aabb = getEntityAabb(entity, viewer, objectId);
        const props = uniqueProps([
          ...extractMetaAttributes(metaObject),
          ...extractPsets(metaObject),
          ...deriveBoundsMeasurements(aabb),
        ]);

        setActive({ objectId, guid, name, type, props, aabb });
        setInspectorOpen(true);
      }

      canvas.addEventListener("click", handleClick);

      function handleCanvasWheel(ev) {
        if (ev.cancelable) ev.preventDefault();
        ev.stopPropagation();
      }
      canvas.addEventListener("wheel", handleCanvasWheel, { passive: false });

      function handleKeyDown(ev) {
        if (ev.key !== "Escape") return;
        if (selectedIdRef.current) {
          setSelectedById(selectedIdRef.current, false);
          selectedIdRef.current = null;
        }
        setActive(null);
      }
      window.addEventListener("keydown", handleKeyDown);

      removeClick = () => {
        canvas.removeEventListener("click", handleClick);
        canvas.removeEventListener("wheel", handleCanvasWheel);
        window.removeEventListener("keydown", handleKeyDown);
      };

      /** ---------- Hover highlight ---------- */
      let hoverRAF = 0;

      function handlePointerMove(ev) {
        if (!viewerRef.current) return;
        if (hoverRAF) cancelAnimationFrame(hoverRAF);
        hoverRAF = requestAnimationFrame(() => {
          const rect = canvas.getBoundingClientRect();
          const x = ev.clientX - rect.left;
          const y = ev.clientY - rect.top;
          const hit = viewer.scene.pick({
            canvasPos: [x, y],
            pickSurface: true,
            pickInvisible: false,
          });
          const newId = hit?.entity?.id || null;
          const oldId = hoveredIdRef.current;
          if (newId === oldId) return;
          //if (oldId && oldId !== selectedIdRef.current) setHighlightedById(oldId, false);
          hoveredIdRef.current = newId;
          //if (newId && newId !== selectedIdRef.current) setHighlightedById(newId, true);
        });
      }

      function handlePointerLeave() {
        const oldId = hoveredIdRef.current;
        //if (oldId && oldId !== selectedIdRef.current) setHighlightedById(oldId, false);
        hoveredIdRef.current = null;
      }

      canvas.addEventListener("mousemove", handlePointerMove);
      canvas.addEventListener("mouseleave", handlePointerLeave);
      removeHover = () => {
        canvas.removeEventListener("mousemove", handlePointerMove);
        canvas.removeEventListener("mouseleave", handlePointerLeave);
        if (hoverRAF) cancelAnimationFrame(hoverRAF);
      };

      // Viewer is ready — trigger prop URL if one was provided
      setViewerReady(true);

      // Force xeokit to re-measure the canvas after the flexbox layout settles
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
      setTimeout(() => window.dispatchEvent(new Event("resize")), 200);

      // Keep the GL viewport in sync whenever the canvas container resizes
      const ro = new ResizeObserver(() =>
        window.dispatchEvent(new Event("resize")),
      );
      ro.observe(canvas);

      fetchFiles();
    })();

    return () => {
      destroyed = true;
      removeClick?.();
      removeHover?.();
      viewerRef.current?.destroy?.();
      viewerRef.current = null;
      xktLoaderRef.current = null;
      sectionPlanesPluginRef.current?.destroy?.();
      sectionPlanesPluginRef.current = null;
      slicePlaneIdRef.current = null;
      treeViewPluginRef.current = null;
      TreeViewPluginClassRef.current = null;
    };
  }, []);

  /** -------------------- Derived data -------------------- */

  const ifcFiles = useMemo(
    () => files.filter((f) => /\.ifc$/i.test(f)),
    [files],
  );

  useEffect(() => {
    localStorage.setItem(PROPERTY_PREFS_KEY, JSON.stringify(visiblePropertyNames));
  }, [visiblePropertyNames]);

  const allPropertyNames = useMemo(() => {
    const names = new Set(DEFAULT_VISIBLE_PROPERTY_NAMES);
    for (const prop of active?.props ?? []) {
      if (prop?.name) names.add(prop.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [active]);

  const pinnedProps = useMemo(() => {
    const wanted = new Set(visiblePropertyNames.map(normalizePropName));
    return (active?.props ?? []).filter((prop) => wanted.has(normalizePropName(prop.name)));
  }, [active, visiblePropertyNames]);

  const allProps = active?.props ?? [];

  function toggleVisiblePropertyName(name: string) {
    setVisiblePropertyNames((prev) => {
      if (prev.some((p) => normalizePropName(p) === normalizePropName(name))) {
        return prev.filter((p) => normalizePropName(p) !== normalizePropName(name));
      }
      return [...prev, name];
    });
  }

  function resetVisiblePropertyNames() {
    setVisiblePropertyNames(DEFAULT_VISIBLE_PROPERTY_NAMES);
  }

  function renderPropertyRows(props: any[], emptyText: string) {
    if (!props.length) {
      return <div className="ifc-props-empty">{emptyText}</div>;
    }
    return (
      <div className="ifc-props">
        <div className="ifc-props-header">
          <div>Property</div>
          <div>Value</div>
        </div>
        {props.map((prop, i) => (
          <div key={`${prop.pset}-${prop.name}-${i}`} className="ifc-props-row">
            <div className="ifc-props-name">
              <span className="ifc-props-pset">{prop.pset}</span>
              {prop.name}
            </div>
            <div className="ifc-props-value">{formatPropValue(prop.value)}</div>
          </div>
        ))}
      </div>
    );
  }

  function renderInspector({ compactPanel = false } = {}) {
    if (!active) {
      return (
        <div className="ifc-inspector">
          <div className="ifc-props-empty">Select an element to inspect its IFC data.</div>
        </div>
      );
    }

    return (
      <div className={`ifc-inspector${compactPanel ? " ifc-inspector--overlay" : ""}`}>
        <div className="ifc-inspector-header-row">
          <div>
            <div className="ifc-inspector-header">{active.name}</div>
            <div className="ifc-inspector-type">{active.type}</div>
          </div>
          {compactPanel && (
            <button className="ifc-inspector-close" onClick={() => setInspectorOpen(false)}>
              Close
            </button>
          )}
        </div>

        <div className="ifc-inspector-meta">
          <div><strong>GUID:</strong> <code>{active.guid}</code></div>
          <div><strong>Object ID:</strong> <code>{active.objectId}</code></div>
          <div><strong>IFC entity:</strong> {active.type}</div>
        </div>

        <div className="ifc-props-section">
          <div className="ifc-props-title-row">
            <span className="ifc-props-title">Visible Parameters</span>
            <button
              className="ifc-props-settings-btn"
              onClick={() => setPropertySettingsOpen((v) => !v)}
            >
              Customize
            </button>
          </div>
          {propertySettingsOpen && (
            <div className="ifc-props-settings">
              <div className="ifc-props-settings-list">
                {allPropertyNames.map((name) => {
                  const checked = visiblePropertyNames.some(
                    (p) => normalizePropName(p) === normalizePropName(name),
                  );
                  return (
                    <label key={name} className="ifc-props-chip">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVisiblePropertyName(name)}
                      />
                      {name}
                    </label>
                  );
                })}
              </div>
              <button className="ifc-props-reset" onClick={resetVisiblePropertyNames}>
                Reset
              </button>
            </div>
          )}
          {renderPropertyRows(
            pinnedProps,
            "No selected visible parameters are available on this element.",
          )}
        </div>

        <div className="ifc-props-section">
          <div className="ifc-props-title">All Attributes & Property Sets</div>
          {renderPropertyRows(allProps, "No property sets were found for this element.")}
        </div>

        <div className="ifc-inspector-esc-hint">
          Press <kbd>Esc</kbd> to clear selection. Bounds values are derived from the viewer object box.
        </div>
      </div>
    );
  }

  // Generate a stable canvas ID so multiple instances don't collide
  const canvasId = useRef(
    "myCanvas_" + Math.random().toString(36).slice(2),
  ).current;
  const navCubeId = useRef(
    "myNavCubeCanvas_" + Math.random().toString(36).slice(2),
  ).current;

  /** -------------------- Render -------------------- */

  return (
    <div
      className={`ifc-page${className ? " " + className : ""}`}
      style={style}
    >
      {!compact && (
        <div className="ifc-toolbar">
          {/* ── File Group ── */}
          <div className="toolbar-group toolbar-group--file">
            <label className="ifc-file-label">
              Load Local
              <input
                type="file"
                accept=".ifc"
                onChange={onPickLocal}
                className="ifc-file-input"
              />
            </label>
            <label className="ifc-file-label">
              Upload
              <input
                type="file"
                accept=".ifc"
                onChange={onUpload}
                className="ifc-file-input"
              />
            </label>
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="ifc-select"
            >
              <option value="">— Server files —</option>
              {ifcFiles.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <button
              onClick={() => selected && loadIfcFromServer(selected)}
              disabled={!selected || busy}
            >
              Load
            </button>
          </div>

          <div className="toolbar-sep" />

          {/* ── Submissions Group ── */}
          <div className="toolbar-group toolbar-group--submissions">
            <select
              className="ifc-select"
              value={subStudentId ?? ""}
              onChange={(e) =>
                setSubStudentId(e.target.value ? Number(e.target.value) : null)
              }
            >
              <option value="">— Student —</option>
              {subStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                  {s.matriculation_id ? ` (${s.matriculation_id})` : ""}
                </option>
              ))}
            </select>
            <select
              className="ifc-select"
              value={subId ?? ""}
              onChange={(e) =>
                setSubId(e.target.value ? Number(e.target.value) : null)
              }
              disabled={studentSubs.length === 0}
            >
              <option value="">— Submission —</option>
              {studentSubs.map((s) => (
                <option key={s.id} value={s.id}>
                  Assignment {s.assignment_no}
                  {s.ifc_path ? ` · ${s.ifc_path.split(/[/\\]/).pop()}` : ""}
                </option>
              ))}
            </select>
            <button
              onClick={loadIfcFromSubmission}
              disabled={subStudentId == null || subId == null || busy}
            >
              Load Submission
            </button>
          </div>

          <div className="toolbar-sep" />

          <div className="toolbar-group toolbar-group--visibility">
            <button
              onClick={hideSelectedObject}
              disabled={!active?.objectId || busy}
              title="Hide the selected element"
            >
              Hide Selected
            </button>
            <button
              className="btn-ghost"
              onClick={showAllHiddenObjects}
              disabled={hiddenCount === 0 || busy}
              title="Show all hidden elements"
            >
              Show All{hiddenCount ? ` (${hiddenCount})` : ""}
            </button>
          </div>

          <div className="toolbar-sep" />

          <div className="toolbar-group toolbar-group--slicer">
            <select
              className="ifc-select ifc-slicer-axis"
              value={sliceAxis}
              onChange={(e) => changeSliceAxis(e.target.value as "x" | "y" | "z")}
              disabled={busy}
              title="Slice axis"
            >
              <option value="x">Slice X</option>
              <option value="y">Slice Y</option>
              <option value="z">Slice Z</option>
            </select>
            <input
              className="ifc-slicer-range"
              type="range"
              min="0"
              max="100"
              value={slicePercent}
              onChange={(e) => changeSlicePercent(Number(e.target.value))}
              disabled={!slicerActive || busy}
              title="Move slice plane"
            />
            <button
              onClick={() => setSlicerEnabled(!slicerActive)}
              disabled={!loaded || busy}
              title={slicerActive ? "Disable slicer" : "Enable slicer"}
            >
              {slicerActive ? "Slicer Off" : "Slicer On"}
            </button>
            <button
              onClick={flipSlicer}
              disabled={!slicerActive || busy}
              title="Flip slice direction"
            >
              Flip
            </button>
            <button
              className="btn-ghost"
              onClick={() => clearSlicer()}
              disabled={!slicerActive || busy}
              title="Clear slicer"
            >
              Clear
            </button>
          </div>

          <div className="toolbar-sep" />

          <span className="ifc-status">{msg || (busy ? "Working…" : "")}</span>
        </div>
      )}

      {compact ? (
        /* ── Compact: canvas fills full width, tree is a floating overlay ── */
        <div className="ifc-compact-layout">
          <div className="ifc-main">
            <canvas ref={canvasRef} id={canvasId} className="ifc-canvas" />
            <canvas ref={navCubeRef} id={navCubeId} className="ifc-navcube" />

            {/* Floating tree toggle button */}
            <button
              className="ifc-tree-toggle-btn"
              onClick={() => {
                if (!treeOpen) ensureTreePlugin();
                setTreeOpen((o) => !o);
              }}
              title={treeOpen ? "Hide model tree" : "Show model tree"}
            >
              &#9776;
            </button>

            <div className="ifc-compact-actions">
              <button
                onClick={hideSelectedObject}
                disabled={!active?.objectId || busy}
                title="Hide the selected element"
              >
                Hide
              </button>
              <button
                className="btn-ghost"
                onClick={showAllHiddenObjects}
                disabled={hiddenCount === 0 || busy}
                title="Show all hidden elements"
              >
                Show{hiddenCount ? ` ${hiddenCount}` : ""}
              </button>
              <button
                className="btn-ghost"
                onClick={() => setInspectorOpen((v) => !v)}
                disabled={!active}
                title="Show selected element properties"
              >
                Props
              </button>
            </div>

            <div className="ifc-compact-slicer">
              <div className="ifc-compact-slicer-row">
                <select
                  value={sliceAxis}
                  onChange={(e) =>
                    changeSliceAxis(e.target.value as "x" | "y" | "z")
                  }
                  disabled={busy}
                  title="Slice axis"
                >
                  <option value="x">X</option>
                  <option value="y">Y</option>
                  <option value="z">Z</option>
                </select>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={slicePercent}
                  onChange={(e) => changeSlicePercent(Number(e.target.value))}
                  disabled={!slicerActive || busy}
                  title="Move slice plane"
                />
              </div>
              <div className="ifc-compact-slicer-row">
                <button
                  onClick={() => setSlicerEnabled(!slicerActive)}
                  disabled={!loaded || busy}
                  title={slicerActive ? "Disable slicer" : "Enable slicer"}
                >
                  {slicerActive ? "Off" : "Slice"}
                </button>
                <button
                  onClick={flipSlicer}
                  disabled={!slicerActive || busy}
                  title="Flip slice direction"
                >
                  Flip
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => clearSlicer()}
                  disabled={!slicerActive || busy}
                  title="Clear slicer"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Status bar */}
            {(busy || msg) && (
              <div className="ifc-compact-statusbar">
                {busy && <span className="ifc-compact-spinner" />}
                {msg}
              </div>
            )}

            {inspectorOpen && active && (
              <div className="ifc-inspector-overlay">
                {renderInspector({ compactPanel: true })}
              </div>
            )}

            {/* Floating tree drawer — always in DOM so TreeViewPlugin has a stable container */}
            <div className={`ifc-tree-drawer${treeOpen ? " is-open" : ""}`}>
              <div className="ifc-tree-drawer-header">
                <span>Model Tree</span>
                <button
                  className="ifc-tree-drawer-close"
                  onClick={() => setTreeOpen(false)}
                >
                  ✕
                </button>
              </div>
              <div ref={treeViewRef} className="ifc-tree" />
            </div>
          </div>
        </div>
      ) : (
        /* ── Full: sidebar + canvas side by side ── */
        <div className="ifc-layout">
          <aside className="ifc-sidebar">
            <div
              className={`ifc-panel ifc-panel--tree${treeOpen ? " is-open" : ""}`}
            >
              <button
                className="ifc-panel-header"
                onClick={() => {
                  if (!treeOpen) ensureTreePlugin();
                  setTreeOpen((o) => !o);
                }}
              >
                <span>Model Tree</span>
                <span className="ifc-panel-chevron">
                  {treeOpen ? "▲" : "▼"}
                </span>
              </button>
              <div className="ifc-panel-body">
                <div ref={treeViewRef} className="ifc-tree" />
              </div>
            </div>

            <div
              className={`ifc-panel ifc-panel--inspector${inspectorOpen ? " is-open" : ""}`}
            >
              <button
                className="ifc-panel-header"
                onClick={() => setInspectorOpen((o) => !o)}
              >
                <span>Element Properties</span>
                <span className="ifc-panel-chevron">
                  {inspectorOpen ? "▲" : "▼"}
                </span>
              </button>
              <div className="ifc-panel-body">
                {renderInspector()}
              </div>
            </div>
          </aside>

          <div className="ifc-main">
            <canvas ref={canvasRef} id={canvasId} className="ifc-canvas" />
            <canvas ref={navCubeRef} id={navCubeId} className="ifc-navcube" />
          </div>
        </div>
      )}
    </div>
  );
}
