// M&m 수학훈련소 사진 저장소 (Cloudflare Worker: mnm-photo-api)
// 이 파일을 Cloudflare 대시보드 › Workers › mnm-photo-api › 코드 편집 에 붙여넣고 배포한다.
// 필요한 바인딩(기존 그대로): PHOTOS = R2 버킷 mnm-private-photos, AI = Workers AI, (선택) FIREBASE_PROJECT_ID
//
// 출입 확인(2026-10-30 추가)
// - 앱이 보내는 Firebase 로그인 증표(ID 토큰)로 Firestore에 직접 문서를 읽어 본다. Firestore 보안 규칙이
//   원장/학생 여부를 판단하므로, 저장소는 그 결과만 따른다.
//   · 원장: 토큰의 uid가 DIRECTOR_UID이고 meta/settings를 읽을 수 있음
//   · 학생: studentSessions/{uid}의 studentId로 students/{studentId}를 읽을 수 있음(비밀번호까지 맞는 세션만 가능)
// - 올리기: 원장·학생만, 사진/PDF만, 15MB까지. 누가 올렸는지 사진에 기록한다.
// - 지우기: 원장은 모두, 학생은 자기가 올린 사진만.
// - AI 분석: 원장만.
// - 사진 보기(GET /photo): <img> 태그는 증표를 보낼 수 없으므로 그대로 둔다. 주소에 무작위 문자열이 있어 짐작할 수 없다.

const DIRECTOR_UID = "bcCt2VfFy2dyS786zXGpH0fuHIi2";
const DEFAULT_PROJECT_ID = "math-master-6a888";
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-MNM-Role",
  "Access-Control-Max-Age": "86400",
};

// ---------- 출입 확인 ----------
function projectId(env) { return env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID; }

function decodeJwtPayload(token) {
  const part = String(token).split(".")[1];
  if (!part) throw new Error("bad token");
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function firestoreGet(env, path, token) {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId(env)}/databases/(default)/documents/${path}`;
  return fetch(url, { headers: { Authorization: "Bearer " + token } });
}

const authCache = new Map(); // token -> { auth, until }

// 반환: { role: 'director'|'student', uid, studentId? } 또는 null
async function authorize(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;

  let claims;
  try { claims = decodeJwtPayload(token); } catch { return null; }
  const pid = projectId(env);
  // 빠른 1차 거르기(진짜 검증은 아래 Firestore 호출에서 Google이 한다)
  if (!claims || !claims.sub || claims.aud !== pid ||
      claims.iss !== `https://securetoken.google.com/${pid}` ||
      !claims.exp || claims.exp * 1000 < Date.now()) return null;

  const cached = authCache.get(token);
  if (cached && cached.until > Date.now()) return cached.auth;

  let auth = null;
  if (claims.sub === DIRECTOR_UID) {
    const r = await firestoreGet(env, "meta/settings", token);
    if (r.ok || r.status === 404) auth = { role: "director", uid: claims.sub };
  } else {
    const s = await firestoreGet(env, "studentSessions/" + encodeURIComponent(claims.sub), token);
    if (s.ok) {
      const doc = await s.json().catch(() => null);
      const studentId = doc?.fields?.studentId?.stringValue || "";
      if (studentId) {
        const st = await firestoreGet(env, "students/" + encodeURIComponent(studentId), token);
        if (st.ok) auth = { role: "student", uid: claims.sub, studentId };
      }
    }
  }

  if (auth) {
    authCache.set(token, { auth, until: Math.min(claims.exp * 1000, Date.now() + 5 * 60 * 1000) });
    if (authCache.size > 500) authCache.delete(authCache.keys().next().value);
  }
  return auth;
}

const unauthorized = () => json({ ok: false, error: "로그인이 필요해요" }, 401, corsHeaders);
const forbidden = () => json({ ok: false, error: "권한이 없어요" }, 403, corsHeaders);

function allowedUploadType(type, name) {
  const t = String(type || "").toLowerCase();
  if (t && t !== "application/octet-stream") return t.startsWith("image/") || t === "application/pdf";
  // 일부 휴대폰은 파일 종류를 비워서 보낸다: 확장자로 판단
  return /\.(jpe?g|png|gif|webp|heic|heif|bmp|pdf)$/i.test(String(name || ""));
}

// ---------- 문제 분석(원장 전용) ----------
const ANALYSIS_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
// Published Workers AI rates in USD per million tokens, 2026-11-30.
const VISION_TOKEN_RATES={input:0.0485,output:0.676};
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function isModelLicenseError(err) {
  const msg = String(err?.message || err || "");
  return /5016|prompt[\s\S]*agree|license|acceptable use policy/i.test(msg);
}

async function runAnalysisModel(env, input, observe) {
  if(typeof env.AI?.run!=='function') throw new Error('Workers AI binding is missing');
  const run=async payload=>{
    const start=Date.now();
    let output;
    try{return output=await env.AI.run(ANALYSIS_MODEL,payload);}
    finally{
      if(observe){
        const usage=output?.usage;
        const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
        const inputTokens=count(usage?.prompt_tokens??usage?.input_tokens);
        const outputTokens=count(usage?.completion_tokens??usage?.output_tokens);
        observe({model:ANALYSIS_MODEL,elapsedMs:Date.now()-start,returned:output!==undefined,inputTokens,outputTokens,
          estimatedModelUsd:inputTokens===null||outputTokens===null?null:Number(((inputTokens*VISION_TOKEN_RATES.input+outputTokens*VISION_TOKEN_RATES.output)/1e6).toFixed(9))});
      }
    }
  };
  try {
    return await run(input);
  } catch (err) {
    if (!isModelLicenseError(err)) throw err;
    await run({ prompt: "agree" });
    return await run(input);
  }
}

function safeKey(value = "") {
  return String(value)
    .replace(/[^a-zA-Z0-9._/-]/g, "_")
    .replace(/\.\./g, "_")
    .replace(/^\/+/, "");
}

function cleanString(v, max = 300) {
  return String(v ?? "").trim().slice(0, max);
}

function uniqueStrings(v, maxItems = 12, maxLen = 80) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(x => cleanString(x, maxLen)).filter(Boolean))].slice(0, maxItems);
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function normalizeAnalysis(a = {}) {
  return {
    conceptTags: uniqueStrings(a.conceptTags),
    mainConceptId: cleanString(a.mainConceptId, 100),
    relatedConceptIds: uniqueStrings(a.relatedConceptIds, 10, 100),
    geometryStructure: cleanString(a.geometryStructure, 240),
    askType: cleanString(a.askType, 60),
    solutionSkills: uniqueStrings(a.solutionSkills),
    predictedDifficulty: cleanString(a.predictedDifficulty, 40),
    confidence: clamp01(a.confidence),
  };
}

function parseModelJson(output) {
  let text = "";
  if (typeof output === "string") text = output;
  else if (typeof output?.response === "string") text = output.response;
  else if (typeof output?.result === "string") text = output.result;
  else if (output?.response && typeof output.response === "object") return output.response;
  else if (output?.result && typeof output.result === "object") return output.result;
  else if (output && typeof output === "object" && output.analysis) return output.analysis;

  text = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("AI response did not contain JSON");
  return JSON.parse(text.slice(first, last + 1));
}

function bytesToDataUrl(bytes, contentType = "image/jpeg") {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return `data:${contentType};base64,${btoa(binary)}`;
}

function extractPhotoKey(imageUrl = "") {
  try {
    const u = new URL(imageUrl);
    if (u.pathname !== "/photo") return "";
    return safeKey(u.searchParams.get("key") || "");
  } catch {
    return "";
  }
}

async function loadProblemImage(payload, env) {
  if (!env.PHOTOS) throw new Error("R2 binding PHOTOS is missing");

  const key = safeKey(payload.cropKey || payload.imageKey || "") ||
    extractPhotoKey(payload.imageUrl || "");

  if (!key || key.startsWith('_school-exam-private/')) throw new Error("cropKey is required for private problem analysis");

  const object = await env.PHOTOS.get(key);
  if (!object) throw new Error("Problem crop not found in R2");

  const size = Number(object.size || 0);
  if (size > MAX_IMAGE_BYTES) throw new Error("Problem crop is too large");

  const buffer = await object.arrayBuffer();
  const contentType = object.httpMetadata?.contentType || "image/jpeg";
  return { key, image: bytesToDataUrl(new Uint8Array(buffer), contentType) };
}

function normalizeSegments(v) {
  const rows = Array.isArray(v?.segments) ? v.segments : Array.isArray(v) ? v : [];
  return rows.map((x, i) => {
    const box = x?.box || x?.bbox || {};
    const printed = String(x?.problemNo ?? x?.no ?? '').trim();
    const n = Number(printed.match(/^(?:문제\s*)?0*([1-9]\d{0,3})[.)번]?$/)?.[1]||0);
    const clamp = z => Math.max(0, Math.min(1, Number(z) || 0));
    const left = clamp(box.left ?? box.x0 ?? x?.left);
    const top = clamp(box.top ?? box.y0 ?? x?.top);
    const right = clamp(box.right ?? box.x1 ?? x?.right);
    const bottom = clamp(box.bottom ?? box.y1 ?? x?.bottom);
    const problemNo = String(n || i + 1).padStart(2, '0');
    return {problemNo,printedProblemNo:n?problemNo:'',idSource:n?'ai-read':'app-generated',left,top,right,bottom};
  }).filter(x => x.right > x.left + .05 && x.bottom > x.top + .03).slice(0, 30);
}

function distinctPdfRegions(regions){
  const kept=[];
  const area=r=>(r.right-r.left)*(r.bottom-r.top);
  for(const r of regions){
    const duplicate=kept.some(k=>{
      if((r.printedProblemNo||r.problemNo)!==(k.printedProblemNo||k.problemNo)) return false;
      const overlap=Math.max(0,Math.min(k.right,r.right)-Math.max(k.left,r.left))*Math.max(0,Math.min(k.bottom,r.bottom)-Math.max(k.top,r.top));
      return overlap/(area(k)+area(r)-overlap)>=.92;
    });
    if(!duplicate) kept.push(r);
  }
  return kept;
}
function segmentationPrompt(payload) {
  return `이 이미지는 한국 수학 교재/PDF의 한 페이지다. 문제은행 수집을 위해 이 페이지에 실제로 존재하는 독립 문항의 경계를 찾아라.
문항번호가 보이면 그대로 숫자로 읽고, 각 문항 전체(문제문장, 보기, 도형, 표)를 빠짐없이 포함하는 사각형을 이미지 전체 기준 0~1 좌표로 반환한다.
머리말, 쪽번호, 단원제목, 정답표, 해설만 있는 영역은 문항으로 만들지 않는다. 2단 편집이면 좌우 문항을 각각 분리한다.
최대 20개까지만 반환한다. 좌표는 0~1 사이 숫자다. 각 문항은 아래처럼 좌표를 평탄하게 적어라.
반드시 JSON 객체 하나만 반환한다. 설명, 마크다운, 코드펜스, 주석은 쓰지 않는다.
형식: {"segments":[{"problemNo":"1","left":0.05,"top":0.08,"right":0.95,"bottom":0.30}]}
문항이 없으면 {"segments":[]}. 페이지 번호: ${cleanString(payload.page,20)} / 파일: ${cleanString(payload.fileName,180)}`;
}

async function segmentProblemPageWithRetry(env, image, payload, observe) {
  const system = "You locate math problem regions on a page image. Return one compact JSON object only.";
  const run = (content, maxTokens) => runAnalysisModel(env, {
    messages: [
      { role: "system", content: system },
      { role: "user", content },
    ],
    image,
    max_tokens: maxTokens,
    temperature: 0.05,
  },observe);

  const firstOutput = await run(segmentationPrompt(payload), 2048);
  try {
    return parseModelJson(firstOutput);
  } catch (firstError) {
    // The vision model sometimes returns malformed/truncated JSON. Retry once with
    // a shorter instruction so one bad completion does not immediately abort a PDF.
    const retryPrompt = `다시 답하라. 첨부 페이지의 독립된 수학 문항 경계만 찾는다. 각 문항 전체를 포함하는 0~1 좌표를 쓴다. 좌표는 left,top,right,bottom 숫자다. 최대 20개.
JSON 객체 하나만 출력: {"segments":[{"problemNo":"1","left":0.05,"top":0.08,"right":0.95,"bottom":0.30}]}
문항이 없으면 {"segments":[]}. 설명이나 다른 문자는 출력하지 않는다. 페이지 ${cleanString(payload.page,20)}.`;
    try {
      const retryOutput = await run(retryPrompt, 2048);
      return parseModelJson(retryOutput);
    } catch (retryError) {
      throw new Error(`AI 응답 JSON을 읽지 못했습니다. 첫 시도: ${cleanString(firstError?.message,240)} · 재시도: ${cleanString(retryError?.message,240)}`);
    }
  }
}

function analysisPrompt(payload) {
  const context = {
    problemNo: cleanString(payload.problemNo, 20),
    grade: cleanString(payload.grade, 30),
    semester: cleanString(payload.semester, 30),
    majorUnit: cleanString(payload.majorUnit, 120),
    extractedText: cleanString(payload.extractedText, 6000),
    taxonomyVersion: cleanString(payload.taxonomyVersion, 80),
  };

  return `너는 한국 중학교 수학 문항을 문제은행용 메타데이터로 분류하는 분석기다.
반드시 첨부된 문제 이미지와 추출 텍스트를 함께 보고 판단한다.
이미지에서 도형의 실제 배치, 표시, 평행/수직/중점/등변/원/접선/보조선/접기 관계를 읽어라.
텍스트가 깨졌거나 이미지와 충돌하면 이미지 증거를 우선하되 확신도를 낮춰라.
정답을 풀어내는 것이 목적이 아니라 검색 가능한 구조를 분류하는 것이 목적이다.

분류 원칙:
- conceptTags: 교육과정 개념 태그. 예: 이등변삼각형, 삼각형의 외심, 삼각형의 내심, 평행사변형, 사다리꼴, 직사각형, 마름모, 정사각형, 닮음.
- mainConceptId: 이 문제 해결에 가장 중심적인 개념 1개. 짧은 한국어 표준명.
- relatedConceptIds: 함께 필요한 관련 개념.
- geometryStructure: "같은 모양의 문제"를 검색할 수 있을 만큼 구조적으로 기술. 숫자나 점 이름에 과도하게 의존하지 말 것. 예: "이등변삼각형 내부에 꼭짓점에서 밑변으로 선분을 그어 두 삼각형이 생기는 구조".
- askType: 최종적으로 묻는 것. 각도/길이/넓이/둘레/비/개수/증명/기타 중 가장 적절한 하나.
- solutionSkills: 실제 풀이에 필요한 기술. 예: 합동, 이등변삼각형의 성질, 외심 성질, 내심 성질, 평행선의 성질, 닮음비, 넓이 관계, 중점 활용, 접기 대응.
- predictedDifficulty: 하/중/상 중 하나.
- confidence: 0~1. 이미지나 텍스트가 불완전하거나 분류가 애매하면 0.75 미만으로 낮춰라.
추측으로 빈칸을 채우지 말고 확실하지 않은 배열 값은 제외한다.

문항 문맥:
${JSON.stringify(context)}

다음 JSON 객체만 출력하라. 설명, 마크다운, 코드펜스 금지.
{"conceptTags":[],"mainConceptId":"","relatedConceptIds":[],"geometryStructure":"","askType":"","solutionSkills":[],"predictedDifficulty":"","confidence":0}`;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pdfImportTick(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === '/pdf-imports' || url.pathname.startsWith('/pdf-imports/')) {
      try {
        const auth = await authorize(request, env);
        if (!auth) return unauthorized();
        return await pdfImportApi(request, env, url, auth);
      } catch (err) { return json({ok:false,error:String(err?.message||err)},500,corsHeaders); }
    }
    if (request.method === "GET" && url.pathname === "/health") {
      if (!env.PHOTOS) {
        return json({ ok: false, error: "R2 binding PHOTOS is missing" }, 500, corsHeaders);
      }
      return json({
        ok: true,
        service: "mnm-photo-api",
        storage: "R2",
        binding: "PHOTOS",
        ai: Boolean(env.AI),
        aiLicenseAutoRetry: true,
        authRequired: true,
        workerVersion: PDF_JOB_VERSION,
        pdfBackgroundSupported: true,
        textbookShelfSupported: true,
        textbookArchiveSupported: true,
        textbookTeacherSupported: true,
        textbookSeparatedRolesSupported: true,
        textbookDeferredPageCount: true,
        textbookArchiveOnly: env.TEXTBOOK_ARCHIVE_ONLY === '1',
        pdfMultipartSupported: true,
        pdfMaxSourceBytes: PDF_SOURCE_MAX_BYTES,
        pdfSourcePartBytes: PDF_SOURCE_PART_BYTES,
        pdfSchedulerReady: await pdfSchedulerReady(env),
        firebaseProject: projectId(env),
      }, 200, corsHeaders);
    }

    if (request.method === "POST" && url.pathname === "/upload") {
      try {
        if (!env.PHOTOS) {
          return json({ ok: false, error: "R2 binding PHOTOS is missing" }, 500, corsHeaders);
        }
        const auth = await authorize(request, env);
        if (!auth) return unauthorized();

        const declared = Number(request.headers.get("content-length") || 0);
        if (declared > MAX_UPLOAD_BYTES + 64 * 1024) {
          return json({ ok: false, error: "파일이 너무 커요(15MB까지)" }, 413, corsHeaders);
        }

        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof file === "string") {
          return json({ ok: false, error: "file is required" }, 400, corsHeaders);
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          return json({ ok: false, error: "파일이 너무 커요(15MB까지)" }, 413, corsHeaders);
        }
        if (!allowedUploadType(file.type, file.name)) {
          return json({ ok: false, error: "사진이나 PDF만 올릴 수 있어요" }, 415, corsHeaders);
        }

        // 학생은 본인 이름으로만 저장된다(폼의 studentId는 원장이 올릴 때만 쓴다).
        const owner = auth.role === "student"
          ? safeKey(auth.studentId)
          : safeKey(form.get("studentId") || "director");
        const category = safeKey(form.get("category") || "general");
        const ext = (file.name && file.name.includes(".") ? file.name.split(".").pop() : "jpg")
          .replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "jpg";

        const id = crypto.randomUUID();
        const key = `mnm/${owner}/${category}/${Date.now()}-${id}.${ext}`;

        await env.PHOTOS.put(key, file.stream(), {
          httpMetadata: { contentType: file.type || "application/octet-stream" },
          customMetadata: {
            studentId: owner,
            category,
            uploaderUid: auth.uid,
            uploaderRole: auth.role,
            firebaseProject: projectId(env),
          },
        });

        return json({
          ok: true,
          key,
          size: file.size,
          contentType: file.type || "application/octet-stream",
        }, 201, corsHeaders);
      } catch (err) {
        return json({
          ok: false,
          error: "Upload failed",
          detail: String(err?.message || err),
        }, 500, corsHeaders);
      }
    }

    if (request.method === "GET" && url.pathname === "/photo") {
      try {
        const key = safeKey(url.searchParams.get("key") || "");
        if (!key || pdfPrivateMediaKey(key)) {
          return json({ ok: false, error: 'key is required' }, 400, corsHeaders);
        }

        const object = await env.PHOTOS.get(key);
        if (!object) return json({ ok: false, error: "Photo not found" }, 404, corsHeaders);

        const headers = new Headers(corsHeaders);
        object.writeHttpMetadata(headers);
        headers.set("etag", object.httpEtag);
        headers.set("cache-control", "private, max-age=3600");

        return new Response(object.body, { headers });
      } catch (err) {
        return json({
          ok: false,
          error: "Read failed",
          detail: String(err?.message || err),
        }, 500, corsHeaders);
      }
    }

    if (request.method === "DELETE" && url.pathname === "/photo") {
      try {
        const auth = await authorize(request, env);
        if (!auth) return unauthorized();

        const key = safeKey(url.searchParams.get("key") || "");
        if (!key || pdfPrivateMediaKey(key)) return json({ ok: false, error: "key is required" }, 400, corsHeaders);

        if (auth.role !== "director") {
          // 학생은 자기가 올린 사진만 지울 수 있다.
          const head = await env.PHOTOS.head(key);
          if (!head) return json({ ok: true, deleted: false, key }, 200, corsHeaders);
          const meta = head.customMetadata || {};
          const mine = meta.uploaderUid === auth.uid ||
            (meta.uploaderRole === "student" && meta.studentId === safeKey(auth.studentId));
          if (!mine) return forbidden();
        }

        await env.PHOTOS.delete(key);
        return json({ ok: true, deleted: true, key }, 200, corsHeaders);
      } catch (err) {
        return json({
          ok: false,
          error: "Delete failed",
          detail: String(err?.message || err),
        }, 500, corsHeaders);
      }
    }

    if (request.method === "POST" && url.pathname === "/segment-problem-page") {
      try {
        const auth = await authorize(request, env);
        if (!auth) return unauthorized();
        if (auth.role !== "director") return forbidden();

        if (!env.AI) return json({ ok:false, error:"Workers AI binding AI is missing" },500,corsHeaders);
        if (!env.PHOTOS) return json({ ok:false, error:"R2 binding PHOTOS is missing" },500,corsHeaders);

        const contentType=request.headers.get("content-type")||"";
        if(!contentType.includes("application/json")) {
          return json({ok:false,error:"application/json is required"},415,corsHeaders);
        }

        const payload=await request.json();
        const {key,image}=await loadProblemImage(payload,env);

        const parsed=await segmentProblemPageWithRetry(env,image,payload);

        return json({
          ok:true,
          page:Number(payload.page||0)||null,
          cropKey:key,
          model:ANALYSIS_MODEL,
          segments:distinctPdfRegions(normalizeSegments(parsed))
        },200,corsHeaders);

      } catch(err) {
        return json({
          ok:false,
          error:"Problem page segmentation failed",
          detail:String(err?.message||err)
        },500,corsHeaders);
      }
    }

    if (request.method === "POST" && url.pathname === "/analyze-problem") {
      try {
        const auth = await authorize(request, env);
        if (!auth) return unauthorized();
        if (auth.role !== "director") return forbidden();

        if (!env.AI) {
          return json({ ok: false, error: "Workers AI binding AI is missing" }, 500, corsHeaders);
        }

        if (!env.PHOTOS) {
          return json({ ok: false, error: "R2 binding PHOTOS is missing" }, 500, corsHeaders);
        }

        const contentType = request.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
          return json({ ok: false, error: "application/json is required" }, 415, corsHeaders);
        }

        const payload = await request.json();
        const { key, image } = await loadProblemImage(payload, env);
        const prompt = analysisPrompt(payload);

        const output = await runAnalysisModel(env, {
          messages: [
            {
              role: "system",
              content: "You are a precise Korean mathematics problem taxonomy classifier. Return JSON only.",
            },
            {
              role: "user",
              content: prompt,
            },
          ],
          image,
          max_tokens: 900,
          temperature: 0.1,
        });

        const parsed = parseModelJson(output);
        const analysis = normalizeAnalysis(parsed?.analysis || parsed);

        return json({
          ok: true,
          problemId: cleanString(payload.problemId, 160),
          cropKey: key,
          model: ANALYSIS_MODEL,
          taxonomyVersion: cleanString(payload.taxonomyVersion, 80),
          analysis,
        }, 200, corsHeaders);

      } catch (err) {
        return json({
          ok: false,
          error: "Problem analysis failed",
          detail: String(err?.message || err),
        }, 500, corsHeaders);
      }
    }

    return json({
      ok: false,
      error: "Not found",
      available: [
        "GET /health",
        "POST /upload",
        "GET /photo?key=...",
        "DELETE /photo?key=...",
        "POST /analyze-problem",
        "POST /segment-problem-page",
      ],
    }, 404, corsHeaders);
  },
};


// Appended to mnm-photo-api.js. R2 checkpoints + scheduled events survive browser closure.
const PDF_JOB_VERSION = '2026-12-02-background-v8-textbook-archive-first';
const PDF_SOURCE_MAX_BYTES = 512 * 1024 * 1024;
const PDF_SOURCE_PART_BYTES = 8 * 1024 * 1024;
const PDF_JOB_ROOT = '_pdf-import/jobs/';
const PDF_TICK_KEY = '_pdf-import/scheduler.json';
const PDF_LOCK_KEY = '_pdf-import/lease.json';
const pdfJsonOptions = {httpMetadata:{contentType:'application/json'}};
function pdfPrivateMediaKey(key){
  return key.startsWith('_pdf-import/') || key.startsWith('_school-exam-private/') ||
    (key.startsWith('mnm/director/pdf-import/')&&!/^mnm\/director\/pdf-import\/[^/]+\/crops\/\d+-\d+\.png$/.test(key));
}
async function schoolExamPrivateFile(request,bucket,uid,hash){
  const reply=(body,status)=>json(body,status,corsHeaders);
  if(!/^[a-f0-9]{64}$/.test(hash||'')) return reply({ok:false,error:'원본 파일 식별자가 올바르지 않습니다.'},400);
  const key=`_school-exam-private/${uid}/${hash}`;
  if(request.method==='GET'){
    const file=await bucket.get(key);
    if(!file) return reply({ok:false,error:'보관된 원본을 찾지 못했습니다.'},404);
    return new Response(file.body,{headers:{...corsHeaders,'Content-Type':file.httpMetadata.contentType,
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'attachment'}});
  }
  if(request.method!=='POST') return reply({ok:false,error:'지원하지 않는 요청입니다.'},405);
  let data;
  try{data=await pdfReadBoundedBody(request,MAX_UPLOAD_BYTES);}catch(_){return reply({ok:false,error:'전송이 중단됐거나 파일이 15MB를 넘었습니다.'},413);}
  const signature=new TextDecoder('ascii').decode(data.subarray(0,12));
  const type=signature.startsWith('%PDF-')?'application/pdf':data[0]===255&&data[1]===216&&data[2]===255?'image/jpeg':
    data[0]===137&&signature.slice(1,8)==='PNG\r\n\x1a\n'?'image/png':
    signature.startsWith('RIFF')&&signature.slice(8)==='WEBP'?'image/webp':'';
  if(!type) return reply({ok:false,error:'PDF, JPG, PNG, WebP 파일을 선택하세요.'},415);
  if(await pdfHash(data)!==hash) return reply({ok:false,error:'전송 파일의 무결성을 확인하지 못했습니다.'},422);
  const stored=await bucket.put(key,data,{httpMetadata:{contentType:type},onlyIf:{etagDoesNotMatch:'*'}});
  return reply({ok:true,hash,bytes:data.byteLength,type,reused:!stored},stored?201:200);
}
const pdfJobKey = (uid,id) => `${PDF_JOB_ROOT}${uid}/${id}.json`;
const pdfPublicJob = j => ({id:j.id,fileName:j.fileName,fileHash:j.fileHash,pageCount:j.pageCount,status:j.status,
  uploadedPages:j.uploadedPages,donePages:j.donePages,failedPages:j.failedPages,problemCount:j.problemCount,currentPage:j.currentPage||null,
  unsegmentedPages:j.unsegmentedPages||[],error:j.error||'',createdAt:j.createdAt,updatedAt:j.updatedAt,sourceUploaded:!!j.sourceUploaded,
  sourceParts:Object.keys(j.sourceUpload?.parts||{}).map(Number),sourcePartSize:PDF_SOURCE_PART_BYTES,
  sourceFingerprintVerified:!!j.sourceFingerprintVerified,...pdfLibraryInfo(j)});
function pdfLibraryInfo(job){
  return job.textbookId?{textbookId:job.textbookId,assetKind:job.assetKind}:{};
}
function pdfValidPageCount(count){return Number.isInteger(count)&&count>=1&&count<=600;}
async function pdfRead(bucket,key){const o=await bucket.get(key);return o?{value:await o.json(),etag:o.etag}:null;}
async function pdfWrite(bucket,key,value,etag){return bucket.put(key,JSON.stringify(value),{...pdfJsonOptions,...(etag?{onlyIf:{etagMatches:etag}}:{})});}
async function pdfHash(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');}
async function pdfOriginalFingerprintMatches(job,parts){
  const hashes=parts.map(part=>part.sha256);
  if(hashes.some(hash=>!hash))return false;
  const fingerprint=hashes.length===1?hashes[0]:await pdfHash(new TextEncoder().encode(`mnm-pdf-parts-v1:${job.sourceUpload.size}:${hashes.join(':')}`));
  return fingerprint===job.fileHash;
}
async function pdfSchedulerReady(env){const tick=await pdfRead(env.PHOTOS,PDF_TICK_KEY);return !!tick&&Date.now()-tick.value.at<180000;}
async function pdfTextbookCover(request,bucket,uid,id,automatic){
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id||'')) return json({ok:false,error:'교재 ID를 확인해주세요.'},400,corsHeaders);
  const key=`_pdf-import/covers/${uid}/${id}`;
  if(request.method==='GET'){
    const image=await bucket.get(key);
    if(!image)return json({ok:false,error:'등록된 표지가 없습니다.'},404,corsHeaders);
    return new Response(image.body,{headers:{...corsHeaders,'Content-Type':image.httpMetadata.contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(request.method!=='POST')return json({ok:false,error:'지원하지 않는 요청입니다.'},405,corsHeaders);
  const data=await pdfReadBoundedBody(request,2*1024*1024);
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const type=data.length>=8&&view.getUint32(0)===0x89504e47&&view.getUint32(4)===0x0d0a1a0a?'image/png':
    data.length>=3&&data[0]===255&&data[1]===216&&data[2]===255?'image/jpeg':
    data.length>=12&&view.getUint32(0)===0x52494646&&view.getUint32(8)===0x57454250?'image/webp':'';
  if(!type)return json({ok:false,error:'JPG, PNG 또는 WebP 표지 이미지를 선택해주세요.'},415,corsHeaders);
  if(!automatic){
    await bucket.put(key,data,{httpMetadata:{contentType:type}});
    return json({ok:true},201,corsHeaders);
  }
  const written=await bucket.put(key,data,{httpMetadata:{contentType:type},customMetadata:{automatic:'1'},onlyIf:{etagDoesNotMatch:'*'}});
  const existing=written||await bucket.head(key);
  return json({ok:true,automatic:existing?.customMetadata?.automatic==='1'},written?201:200,corsHeaders);
}
async function pdfImportApi(request,env,url,auth){
  if(auth.role!=='director')return forbidden();
  const bucket=env.PHOTOS;
  if(!bucket)return json({ok:false,error:'R2 binding PHOTOS is missing'},503,corsHeaders);
  const parts=url.pathname.split('/').filter(Boolean),id=parts[1],action=parts[2];
  if(id==='exam-files'&&parts.length===3)return schoolExamPrivateFile(request,bucket,auth.uid,action);
  if(id==='covers')return pdfTextbookCover(request,bucket,auth.uid,action,url.searchParams.get('automatic')==='1');
  if(!id&&request.method==='GET'){
    const cursor=url.searchParams.get('cursor')||undefined;
    const list=await bucket.list({prefix:PDF_JOB_ROOT+auth.uid+'/',limit:50,cursor});
    const rows=[];for(const o of list.objects){const r=await pdfRead(bucket,o.key);if(r)rows.push(pdfPublicJob(r.value));}
    return json({ok:true,jobs:rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),cursor:list.truncated?list.cursor:null,
      textbookArchiveOnly:env.TEXTBOOK_ARCHIVE_ONLY==='1',schedulerReady:await pdfSchedulerReady(env)},200,corsHeaders);
  }
  if(!id&&request.method==='POST'){
    const body=await request.json();
    const source={};for(const k of ['grade','semester','majorUnit','middleUnit','materialKind','school','examYear','examTerm','examType'])source[k]=cleanString(body.sourceMeta?.[k],180);
    source.materialKind=source.materialKind==='exam'?'exam':'textbook';source.examYear=Number(source.examYear)||null;
    const textbookId=body.textbookId||'';
    const deferred=!!textbookId&&body.pageCount===null;
    if(!/^[a-f0-9]{64}$/.test(body.fileHash||'')||(!deferred&&!pdfValidPageCount(body.pageCount)))throw new Error('PDF 식별자 또는 페이지 수가 올바르지 않습니다(최대 600쪽).');
    const answers=!textbookId&&Array.isArray(body.answerMap)?body.answerMap.slice(0,4000):[];
    let assetKind=body.assetKind,jobId;
    const idFor=identity=>pdfHash(new TextEncoder().encode(identity));
    if(textbookId||assetKind){
      const kinds=['problems','answers','teacher'];
      if(!/^[a-zA-Z0-9_-]{1,80}$/.test(textbookId)||!kinds.includes(assetKind))return json({ok:false,error:'교재 PDF 종류를 확인해주세요.'},400,corsHeaders);
      const ids=await Promise.all(kinds.map(kind=>idFor(JSON.stringify(['textbook',auth.uid,textbookId,kind,body.fileHash]))));
      const existing=await Promise.all(ids.map(id=>pdfRead(bucket,pdfJobKey(auth.uid,id))));
      // Reuse pre-registry job IDs, including the two historical answer formats.
      const exact=existing[kinds.indexOf(assetKind)];
      if(exact)return json({ok:true,job:pdfPublicJob(exact.value)},200,corsHeaders);
      const prior=existing.find(Boolean)?.value.assetKind;
      const roleKey=`_pdf-import/textbook-roles/${auth.uid}/${textbookId}/${body.fileHash}.json`;
      const claimed=await bucket.put(roleKey,JSON.stringify({assetKind:prior||assetKind}),{...pdfJsonOptions,onlyIf:{etagDoesNotMatch:'*'}});
      const storedKind=claimed?(prior||assetKind):(await pdfRead(bucket,roleKey))?.value.assetKind;
      if(!kinds.includes(storedKind)||(storedKind==='problems')!==(assetKind==='problems')){
        return json({ok:false,error:'같은 파일이 이 교재의 다른 역할로 이미 등록됐습니다.'},409,corsHeaders);
      }
      assetKind=storedKind;
      jobId=ids[kinds.indexOf(assetKind)];
      source.curriculum=cleanString(body.sourceMeta?.curriculum,120);
      source.edition=cleanString(body.sourceMeta?.edition,120);
    }else jobId=await idFor(auth.uid+body.fileHash+JSON.stringify(source)+JSON.stringify(answers));
    const key=pdfJobKey(auth.uid,jobId),old=await pdfRead(bucket,key);if(old)return json({ok:true,job:pdfPublicJob(old.value)},200,corsHeaders);
    const now=new Date().toISOString(),job={id:jobId,uid:auth.uid,fileHash:body.fileHash,fileName:cleanString(body.fileName,180),pageCount:body.pageCount,sourceMeta:source,answerMap:answers,status:'uploading',uploadedPages:[],donePages:[],failedPages:[],problemCount:0,createdAt:now,updatedAt:now,mediaPrefix:`mnm/director/pdf-import/${crypto.randomUUID()}`};
    if(textbookId)Object.assign(job,{textbookId,assetKind,verifyOriginal:deferred||env.TEXTBOOK_ARCHIVE_ONLY==='1'||body.verifyOriginal===true});
    if(body.allowVision===true&&!textbookId&&!body.localOnly)job.visionAuthorized=true;
    const made=await bucket.put(key,JSON.stringify(job),{...pdfJsonOptions,onlyIf:{etagDoesNotMatch:'*'}});
    return json({ok:true,job:pdfPublicJob(made?job:(await pdfRead(bucket,key)).value)},201,corsHeaders);
  }
  if(!/^[a-f0-9]{64}$/.test(id||''))return json({ok:false,error:'작업을 찾지 못했습니다.'},404,corsHeaders);
  const key=pdfJobKey(auth.uid,id),record=await pdfRead(bucket,key);if(!record)return json({ok:false,error:'작업을 찾지 못했습니다.'},404,corsHeaders);
  const job=record.value;
  const save=async()=>{job.updatedAt=new Date().toISOString();if(!await pdfWrite(bucket,key,job,record.etag))throw new Error('작업 상태가 바뀌었습니다. 다시 확인해주세요.');};
  if(request.method==='GET'&&!action)return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  if(request.method==='GET'&&action==='resume')return json({ok:true,fileName:job.fileName,sourceMeta:job.sourceMeta,answerMap:job.answerMap,...pdfLibraryInfo(job)},200,corsHeaders);
  if(request.method==='GET'&&action==='original-status'){
    const original=await bucket.head(job.mediaPrefix+'/source.pdf');
    const stored=!!(original&&original.size>=5&&(!job.sourceUpload?.size||job.sourceUpload.size===original.size));
    return json({ok:true,stored,bytes:stored?original.size:null,uploadPending:!original&&job.status==='uploading'&&!job.sourceUploaded},200,corsHeaders);
  }
  if(request.method==='GET'&&action==='source'){
    const o=await bucket.get(job.mediaPrefix+'/source.pdf');if(!o)return json({ok:false,error:'원본 업로드가 끝나지 않았습니다.'},404,corsHeaders);
    return new Response(o.body,{headers:{...corsHeaders,'Content-Type':'application/pdf','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  // Read-only audit export includes completed pages even when another page failed.
  if(request.method==='GET'&&action==='audit'){
    const from=Number(url.searchParams.get('from')||1);
    if(!Number.isInteger(from)||from<1||from>job.pageCount)return json({ok:false,error:'페이지 범위 오류'},400,corsHeaders);
    const end=Math.min(job.pageCount,from+9),pages=[];
    for(let n=from;n<=end;n++){
      const [result,history]=await Promise.all([
        pdfRead(bucket,`${job.mediaPrefix}/results/${n}.json`),pdfRead(bucket,`${job.mediaPrefix}/metrics/${n}.json`)
      ]);
      const measurements=[...(history?.value.attempts||[]),...(result?.value.measurement?[result.value.measurement]:[])];
      pages.push({page:n,state:result?'result-stored':job.failedPages.includes(n)?'failed':'pending',attempts:job.pageAttempts?.[n]||0,
        imageKey:`${job.mediaPrefix}/pages/${n}.png`,problems:result?.value.problems||[],measurements:measurements.length?measurements:null});
    }
    return json({ok:true,schema:'mnm-pdf-audit-v1',job:pdfPublicJob(job),sourceMeta:job.sourceMeta,answerMap:job.answerMap,
      accuracyVerified:false,costMeasured:false,pages,nextPage:end<job.pageCount?end+1:null},200,corsHeaders);
  }
  if(request.method==='GET'&&action==='result'){
    const partial=job.status==='error'&&url.searchParams.get('partial')==='1';
    if(!partial&&!['ready','imported'].includes(job.status))return json({ok:false,error:'아직 전체 문항 처리가 끝나지 않았습니다.'},409,corsHeaders);
    const from=Math.max(1,Number(url.searchParams.get('from'))||1),end=Math.min(job.pageCount,from+9);
    if(!Number.isInteger(from)||from>job.pageCount)throw new Error('결과 페이지 범위 오류');
    const done=new Set(job.donePages),problems=[];
    for(let n=from;n<=end;n++){
      if(partial&&!done.has(n))continue;
      const p=await pdfRead(bucket,job.mediaPrefix+'/results/'+n+'.json');
      if(!p||!Array.isArray(p.value.problems))throw new Error(n+'쪽 결과를 확인할 수 없습니다.');
      problems.push(...p.value.problems);
    }
    if(!partial&&!job.problemCount&&!job.textbookId&&job.visionAuthorized)return json({ok:false,error:'문항을 찾지 못했습니다. 검토가 필요합니다.'},422,corsHeaders);
    return json({ok:true,partial,job:pdfPublicJob(job),sourceMeta:job.sourceMeta,answerMap:job.answerMap,problems,nextPage:end<job.pageCount?end+1:null},200,corsHeaders);
  }
  if(request.method!=='POST')return json({ok:false,error:'지원하지 않는 요청입니다.'},405,corsHeaders);
  if(env.TEXTBOOK_ARCHIVE_ONLY==='1'&&job.textbookId&&['pages','start','retry-pages','retry'].includes(action)){
    return json({ok:false,error:'교재 서재는 현재 PDF 원본 보관 모드입니다.',code:'textbook_archive_only'},409,corsHeaders);
  }
  if(action==='source-init'&&job.status==='uploading'){
    const body=await request.json(),size=Number(body.size);
    if(!Number.isSafeInteger(size)||size<5||size>PDF_SOURCE_MAX_BYTES)return json({ok:false,error:'PDF 원본은 한 파일당 512MB까지 지원합니다.'},413,corsHeaders);
    if(job.sourceUploaded)return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
    if(job.sourceUpload&&job.sourceUpload.size!==size)return json({ok:false,error:'이어 올릴 파일의 크기가 기존 파일과 다릅니다.'},409,corsHeaders);
    const sourceKey=job.mediaPrefix+'/source.pdf';
    // Completion can succeed at R2 even when the acknowledgment/state write was interrupted.
    const completed=await bucket.head(sourceKey);
    if(completed?.size===size){
      if(job.verifyOriginal){
        const parts=Object.values(job.sourceUpload?.parts||{}).sort((a,b)=>a.partNumber-b.partNumber);
        if(parts.length!==Math.ceil(size/PDF_SOURCE_PART_BYTES)||!await pdfOriginalFingerprintMatches(job,parts)){
          return json({ok:false,error:'보관 원본의 전송 지문을 확인할 수 없습니다.'},409,corsHeaders);
        }
        job.sourceFingerprintVerified=true;
      }
      job.sourceUploaded=true;await save();return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
    }
    if(job.sourceUpload?.startedAt&&Date.now()-job.sourceUpload.startedAt>6*24*60*60*1000){
      await bucket.resumeMultipartUpload(sourceKey,job.sourceUpload.uploadId).abort().catch(()=>{});job.sourceUpload=null;
    }
    if(!job.sourceUpload){
      const upload=await bucket.createMultipartUpload(sourceKey,{httpMetadata:{contentType:'application/pdf'}});
      job.sourceUpload={uploadId:upload.uploadId,size,parts:{},startedAt:Date.now()};
      try{await save();}catch(e){await upload.abort().catch(()=>{});throw e;}
    }
    return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(action==='source-part'&&job.status==='uploading'){
    const upload=job.sourceUpload,n=Number(parts[3]),count=upload?Math.ceil(upload.size/PDF_SOURCE_PART_BYTES):0;
    if(!upload||job.sourceUploaded||!Number.isInteger(n)||n<1||n>count)return json({ok:false,error:'원본 전송 세션 또는 조각 번호가 올바르지 않습니다.'},409,corsHeaders);
    const expected=n===count?upload.size-(n-1)*PDF_SOURCE_PART_BYTES:PDF_SOURCE_PART_BYTES;
    const bytes=await pdfReadBoundedBody(request,expected);
    if(bytes.byteLength!==expected||(n===1&&new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-'))return json({ok:false,error:'PDF 전송 조각이 손상됐습니다. 같은 파일을 다시 선택해주세요.'},400,corsHeaders);
    const part=await bucket.resumeMultipartUpload(job.mediaPrefix+'/source.pdf',upload.uploadId).uploadPart(n,bytes);
    job.sourceUpload.parts[n]={partNumber:n,etag:part.etag,...(job.verifyOriginal?{sha256:await pdfHash(bytes)}:{})};await save();
    return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(action==='source-complete'&&job.status==='uploading'){
    if(job.sourceUploaded)return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
    const upload=job.sourceUpload;if(!upload)return json({ok:false,error:'원본 전송이 시작되지 않았습니다.'},409,corsHeaders);
    const count=Math.ceil(upload.size/PDF_SOURCE_PART_BYTES),uploaded=Array.from({length:count},(_,i)=>upload.parts[i+1]);
    if(uploaded.some(p=>!p))return json({ok:false,error:'원본 전송이 아직 완료되지 않았습니다.'},409,corsHeaders);
    const sourceKey=job.mediaPrefix+'/source.pdf',existing=await bucket.head(sourceKey);
    const multipart=bucket.resumeMultipartUpload(sourceKey,upload.uploadId);
    if(job.verifyOriginal&&!await pdfOriginalFingerprintMatches(job,uploaded)){
      await multipart.abort().catch(()=>{});job.sourceUpload=null;await save();
      return json({ok:false,error:'입력 파일과 전송 지문이 다릅니다. 동일한 원본을 다시 선택해주세요.'},422,corsHeaders);
    }
    if(existing?.size!==upload.size)await multipart.complete(uploaded.map(({partNumber,etag})=>({partNumber,etag})));
    const complete=await bucket.head(sourceKey);if(complete?.size!==upload.size)throw new Error('원본 전체 크기 검증에 실패했습니다.');
    if(job.verifyOriginal)job.sourceFingerprintVerified=true;
    job.sourceUploaded=true;await save();return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(action==='source'&&job.status==='uploading'){
    const bytes=await request.arrayBuffer();if(bytes.byteLength>MAX_UPLOAD_BYTES||new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw new Error('PDF 원본은 15MB 이하의 PDF 파일이어야 합니다.');
    if(job.verifyOriginal)return json({ok:false,error:'교재 원본은 무결성 검증이 포함된 조각 업로드를 이용해주세요.'},409,corsHeaders);
    await bucket.put(job.mediaPrefix+'/source.pdf',bytes,{httpMetadata:{contentType:'application/pdf'}});job.sourceUploaded=true;await save();return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(action==='archive-original'&&['uploading','stored','archived'].includes(job.status)&&job.textbookId){
    if(!job.sourceUploaded||!await bucket.head(job.mediaPrefix+'/source.pdf'))return json({ok:false,error:'원본 업로드를 먼저 완료해주세요.'},409,corsHeaders);
    if(job.status==='uploading'){job.status=job.assetKind==='problems'?'stored':'archived';await save();}
    return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(action==='source-pages'&&job.textbookId&&['stored','archived'].includes(job.status)){
    const {pageCount}=await request.json();
    if(!pdfValidPageCount(pageCount))return json({ok:false,error:'페이지 수는 1~600쪽이어야 합니다.'},400,corsHeaders);
    if(!job.sourceFingerprintVerified||!await bucket.head(job.mediaPrefix+'/source.pdf'))return json({ok:false,error:'검증된 원본을 먼저 보관해주세요.'},409,corsHeaders);
    if(job.pageCount===pageCount)return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
    if(job.pageCount!==null)return json({ok:false,error:'이미 확인된 페이지 수가 다릅니다.'},409,corsHeaders);
    job.pageCount=pageCount;
    await save();
    return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(job.pageCount===null&&['pages','start','retry-pages','retry'].includes(action)){
    return json({ok:false,error:'원본 페이지 수를 먼저 확인해주세요.'},409,corsHeaders);
  }
  const retryPage=action==='retry-pages'&&job.status==='error';
  if(retryPage||(action==='pages'&&['uploading','stored'].includes(job.status))){
    if(['answers','teacher'].includes(job.assetKind))return json({ok:false,error:'정답·교사용 PDF는 원본과 검수 후보만 보관합니다.'},409,corsHeaders);
    const n=Number(parts[3]);if(!Number.isInteger(n)||n<1||n>job.pageCount)throw new Error('페이지 번호 오류');
    if(retryPage&&(!job.failedPages.includes(n)||job.donePages.includes(n)||await bucket.head(job.mediaPrefix+'/results/'+n+'.json')))return json({ok:false,error:'성공한 페이지는 그대로 보존됩니다.'},409,corsHeaders);
    const form=await request.formData(),file=form.get('file');if(!file||typeof file==='string'||file.size>MAX_IMAGE_BYTES||file.type!=='image/png')throw new Error('페이지 이미지 오류(8MB 이하 PNG)');
    const meta=JSON.parse(String(form.get('meta')||'{}'));
    if(!Number.isFinite(meta.width)||!Number.isFinite(meta.height)||meta.width<1||meta.height<1||meta.width>2000||meta.height>2000)throw new Error('페이지 이미지 크기 오류');
    const bytes=await file.arrayBuffer();if(new Uint8Array(bytes)[0]!==137)throw new Error('PNG 이미지가 아닙니다.');
    await bucket.put(`${job.mediaPrefix}/pages/${n}.png`,bytes,{httpMetadata:{contentType:'image/png'}});
    await pdfWrite(bucket,`${job.mediaPrefix}/pages/${n}.json`,{width:meta.width,height:meta.height,answerPage:!!meta.answerPage,regions:Array.isArray(meta.regions)?meta.regions.slice(0,100):null});
    job.uploadedPages=[...new Set([...job.uploadedPages,n])].sort((a,b)=>a-b);await save();return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);
  }
  if(action==='start'&&['uploading','stored'].includes(job.status)){
    if(['answers','teacher'].includes(job.assetKind)&&job.sourceUploaded){job.status='archived';await save();return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);}
    if(!job.sourceUploaded||job.uploadedPages.length!==job.pageCount)return json({ok:false,error:'원본과 모든 페이지의 업로드를 먼저 완료해주세요.'},409,corsHeaders);
    if(!await pdfSchedulerReady(env))return json({ok:false,error:'서버 예약 실행 설정이 필요합니다. 업로드는 보관됐습니다.',code:'scheduler_not_ready'},503,corsHeaders);
    job.status='queued';await save();return json({ok:true,job:pdfPublicJob(job)},202,corsHeaders);
  }
  if(action==='retry'&&job.status==='error'){
    if(!await pdfSchedulerReady(env))return json({ok:false,error:'서버 예약 실행이 중단됐습니다.'},503,corsHeaders);
    const options=request.body?await request.json():{};
    if(options.localOnly===true)job.visionAuthorized=false;
    job.failedPages=[];job.pageAttempts={};job.error='';job.status='queued';await save();return json({ok:true,job:pdfPublicJob(job)},202,corsHeaders);
  }
  if(action==='imported'&&['ready','imported'].includes(job.status)){job.status='imported';await save();return json({ok:true,job:pdfPublicJob(job)},200,corsHeaders);}
  return json({ok:false,error:'현재 작업 상태에서는 이 요청을 처리할 수 없습니다.'},409,corsHeaders);
}

async function pdfImportTick(env){
  const bucket=env.PHOTOS;if(!bucket)return;
  const heartbeat=await pdfRead(bucket,PDF_TICK_KEY);
  await pdfWrite(bucket,PDF_TICK_KEY,{at:Date.now(),version:PDF_JOB_VERSION,cursor:heartbeat?.value.cursor||null});
  const old=await pdfRead(bucket,PDF_LOCK_KEY);if(old&&old.value.until>Date.now())return;
  const owner=crypto.randomUUID(),lease={owner,until:Date.now()+600000};
  const acquired=await bucket.put(PDF_LOCK_KEY,JSON.stringify(lease),{...pdfJsonOptions,onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}});if(!acquired)return;
  try{
    const list=await bucket.list({prefix:PDF_JOB_ROOT,limit:40,cursor:heartbeat?.value.cursor||undefined});
    const deadline=Date.now()+220000;
    for(const entry of list.objects){
      let r=await pdfRead(bucket,entry.key);if(!r||!['queued','processing'].includes(r.value.status))continue;
      let job=r.value;
      while(Date.now()<deadline&&['queued','processing'].includes(job.status)){
        const n=Array.from({length:job.pageCount},(_,i)=>i+1).find(p=>!job.donePages.includes(p)&&!job.failedPages.includes(p));
        if(!n){job.status=pdfCompletedStatus(job);}
        else{
          // A result may have persisted just before a runtime interruption. Reconcile
          // it BEFORE the attempt limit so successful AI work is never discarded.
          const stored=await pdfRead(bucket,`${job.mediaPrefix}/results/${n}.json`);
          if(stored&&Array.isArray(stored.value.problems)){
            pdfRecordPage(job,n,stored.value);
            job.error='';job.currentPage=null;job.updatedAt=new Date().toISOString();
            if(!await pdfWrite(bucket,entry.key,job,r.etag))break;
            r=await pdfRead(bucket,entry.key);job=r.value;continue;
          }
          job.pageAttempts=job.pageAttempts||{};
          if((job.pageAttempts[n]||0)>=2){
            job.failedPages=[...new Set([...job.failedPages,n])];job.error=`${n}쪽 처리 중 서버 실행이 반복 중단됐습니다. 서버 제한을 확인하고 이 페이지만 재시도해주세요.`;
            if(!await pdfWrite(bucket,entry.key,job,r.etag))break;r=await pdfRead(bucket,entry.key);job=r.value;continue;
          }
          job.pageAttempts[n]=(job.pageAttempts[n]||0)+1;
          job.status='processing';job.currentPage=n;job.updatedAt=new Date().toISOString();
          if(!await pdfWrite(bucket,entry.key,job,r.etag))break;
          r=await pdfRead(bucket,entry.key);job=r.value;
          const start=Date.now(),measurement={method:null,aiCalls:[]};
          try{
            const existing=await pdfRead(bucket,`${job.mediaPrefix}/results/${n}.json`);
            const result=existing?.value||await pdfProcessPage(env,job,n,measurement);
            if(!existing){
              Object.assign(measurement,{elapsedMs:Date.now()-start,outcome:'completed'});
              await pdfWrite(bucket,`${job.mediaPrefix}/results/${n}.json`,{...result,measurement});
            }
            pdfRecordPage(job,n,result);job.error='';
          }catch(e){
            Object.assign(measurement,{elapsedMs:Date.now()-start,outcome:'failed'});
            try{
              const key=`${job.mediaPrefix}/metrics/${n}.json`,history=await pdfRead(bucket,key);
              await pdfWrite(bucket,key,{attempts:[...(history?.value.attempts||[]),measurement]});
            }catch(_){/* A metering write must not change page retry behavior. */}
            job.error=`${n}쪽: ${cleanString(e?.message||e,500)}`;
            if(job.pageAttempts[n]>=2)job.failedPages=[...new Set([...job.failedPages,n])];
          }
        }
        if(job.donePages.length+job.failedPages.length===job.pageCount){
          job.status=pdfCompletedStatus(job);job.currentPage=null;
        }
        job.updatedAt=new Date().toISOString();if(!await pdfWrite(bucket,entry.key,job,r.etag))break;
        r=await pdfRead(bucket,entry.key);job=r.value;
      }
      if(Date.now()>=deadline)break;
    }
    await pdfWrite(bucket,PDF_TICK_KEY,{at:Date.now(),version:PDF_JOB_VERSION,cursor:Date.now()>=deadline?null:list.truncated?list.cursor:null});
  }finally{
    const lock=await pdfRead(bucket,PDF_LOCK_KEY);if(lock?.value.owner===owner)await pdfWrite(bucket,PDF_LOCK_KEY,{owner,until:0},lock.etag);
  }
}
function pdfCompletedStatus(job){
  if(job.failedPages.length)return 'error';
  if(job.problemCount||job.textbookId||!job.visionAuthorized)return 'ready';
  job.error='전체 페이지에서 문항을 찾지 못했습니다.';
  return 'error';
}
function pdfRecordPage(job,n,result){
  job.donePages=[...new Set([...job.donePages,n])];job.problemCount+=result.problems.length;
  if(result.answerPage===false&&!result.problems.length) job.unsegmentedPages=[...new Set([...(job.unsegmentedPages||[]),n])];
}
async function pdfReadBoundedBody(request,maxBytes){
  const declared=Number(request.headers.get('content-length')||0);if(declared>maxBytes)throw new Error('전송 조각 용량 초과');
  if(!request.body)throw new Error('전송 데이터가 없습니다.');
  const reader=request.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)throw new Error('전송 조각 용량 초과');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  return pdfJoin(chunks);
}
async function pdfProcessPage(env,job,n,measurement){
  const m=await pdfRead(env.PHOTOS,`${job.mediaPrefix}/pages/${n}.json`);if(!m)throw new Error('업로드된 페이지 정보가 없습니다.');
  measurement.method=m.value.answerPage?'answer-page':m.value.regions?'pdfjs-text':'vision';
  if(m.value.answerPage)return {answerPage:true,problems:[]};
  if((job.textbookId||!job.visionAuthorized)&&!m.value.regions?.length){measurement.method='manual-review';return {answerPage:false,problems:[]};}
  const object=await env.PHOTOS.get(`${job.mediaPrefix}/pages/${n}.png`);if(!object)throw new Error('페이지 이미지가 없습니다.');
  const bytes=new Uint8Array(await object.arrayBuffer());
  let segments=m.value.regions;
  if(!segments){const parsed=await segmentProblemPageWithRetry(env,bytesToDataUrl(bytes,'image/png'),{page:n,fileName:job.fileName},call=>measurement.aiCalls.push(call));
    if(!Array.isArray(parsed?.segments))throw new Error('AI 응답에 문항 목록이 없습니다.');
    segments=normalizeSegments(parsed);if(!segments.length)throw new Error('문항 경계를 찾지 못했습니다. 확인 후 이 페이지만 재시도해주세요.');}
  segments=distinctPdfRegions(segments);
  const image=await pdfDecodePng(bytes);
  if(image.width!==m.value.width||image.height!==m.value.height)throw new Error('페이지 크기가 업로드 정보와 다릅니다.');
  const problems=[];
  for(let i=0;i<segments.length;i++){
    const s=segments[i],left=Number(s.left),top=Number(s.top),right=Number(s.right),bottom=Number(s.bottom);
    if(![left,top,right,bottom].every(Number.isFinite)||left<0||top<0||right>1||bottom>1||right<=left||bottom<=top)throw new Error('문항 경계 좌표가 올바르지 않습니다.');
    const crop=await pdfCropPng(image,{left,top,right,bottom}),cropKey=`${job.mediaPrefix}/crops/${n}-${i+1}.png`,cropHash=await pdfHash(crop);
    await env.PHOTOS.put(cropKey,crop,{httpMetadata:{contentType:'image/png'}});
    problems.push({problemNo:cleanString(s.problemNo||i+1,60),printedProblemNo:cleanString(s.printedProblemNo??s.problemNo??'',60),page:n,ordinal:i+1,
      ...(s.originalPrintedLabel?{originalPrintedLabel:cleanString(s.originalPrintedLabel,60)}:{}),
      ...(s.numberingSection?{numberingSection:cleanString(s.numberingSection,120)}:{}),
      ...(s.labelOrigin&&Number.isInteger(s.labelOrigin.page)&&s.labelOrigin.page>=1&&s.labelOrigin.page<=job.pageCount&&['L','R'].includes(s.labelOrigin.column)
        ?{labelOrigin:{page:s.labelOrigin.page,column:s.labelOrigin.column,printedLabel:cleanString(s.labelOrigin.printedLabel,60)}}:{}),
      rawText:cleanString(s.rawText||'',10000),cropKey,cropHash,media:[{key:cropKey}],originalRegion:{left,top,right,bottom},segmentationMethod:m.value.regions?'text-rail-sequence':'ai-page-vision',segmentationQuality:m.value.regions?1:0,representative:!!s.representative,idSource:cleanString(s.idSource||'printed-number',60),typeNo:cleanString(s.typeNo||'',60),reviewReason:cleanString(s.reviewReason||'',120)});
  }
  return {answerPage:false,problems};
}

// Browser canvas PNGs: 8-bit RGB/RGBA, non-interlaced. Bound decompression before decoding.
function pdfCrc(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function pdfPngChunk(type,data){const out=new Uint8Array(data.length+12),view=new DataView(out.buffer);view.setUint32(0,data.length);out.set(new TextEncoder().encode(type),4);out.set(data,8);view.setUint32(out.length-4,pdfCrc(out.subarray(4,out.length-4)));return out;}
function pdfJoin(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let off=0;for(const p of parts){out.set(p,off);off+=p.length;}return out;}
async function pdfInflate(bytes,max){const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();const parts=[];let size=0;try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max)throw new Error('PNG 압축 해제 크기 초과');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}return pdfJoin(parts);}
async function pdfDecodePng(bytes){
  if(bytes.length<33||bytes[0]!==137||bytes[1]!==80||bytes[2]!==78||bytes[3]!==71)throw new Error('PNG 형식 오류');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let width,height,channels;const chunks=[];
  for(let p=8;p+12<=bytes.length;){const len=view.getUint32(p),type=new TextDecoder().decode(bytes.subarray(p+4,p+8));if(p+12+len>bytes.length)throw new Error('잘린 PNG');const d=bytes.subarray(p+8,p+8+len);
    if(type==='IHDR'){width=new DataView(d.buffer,d.byteOffset,d.length).getUint32(0);height=new DataView(d.buffer,d.byteOffset,d.length).getUint32(4);channels=d[9]===6?4:d[9]===2?3:0;if(d[8]!==8||d[10]||d[11]||d[12]||!channels||width<1||height<1||width>2000||height>2000)throw new Error('지원하지 않는 PNG 형식');}
    if(type==='IDAT')chunks.push(d);p+=len+12;if(type==='IEND')break;
  }
  if(!width||!height||!chunks.length)throw new Error('PNG 데이터 누락');const stride=width*channels,raw=await pdfInflate(pdfJoin(chunks),(stride+1)*height);if(raw.length!==(stride+1)*height)throw new Error('PNG 픽셀 수 오류');
  const pixels=new Uint8Array(stride*height);let offset=0;
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){const filter=raw[offset++];if(filter>4)throw new Error('PNG 필터 오류');for(let x=0;x<stride;x++){const k=y*stride+x,a=x>=channels?pixels[k-channels]:0,b=y?pixels[k-stride]:0,c=y&&x>=channels?pixels[k-stride-channels]:0;pixels[k]=(raw[offset++]+(filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):paeth(a,b,c)))&255;}}
  return {width,height,channels,pixels};
}
async function pdfCropPng(image,box){
  const x=Math.floor(box.left*image.width),y=Math.floor(box.top*image.height),width=Math.max(1,Math.ceil(box.right*image.width)-x),height=Math.max(1,Math.ceil(box.bottom*image.height)-y),stride=width*image.channels;
  const raw=new Uint8Array((stride+1)*height);for(let row=0;row<height;row++)raw.set(image.pixels.subarray(((y+row)*image.width+x)*image.channels,((y+row)*image.width+x+width)*image.channels),row*(stride+1)+1);
  const compressed=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());const header=new Uint8Array(13),v=new DataView(header.buffer);v.setUint32(0,width);v.setUint32(4,height);header[8]=8;header[9]=image.channels===4?6:2;
  return pdfJoin([new Uint8Array([137,80,78,71,13,10,26,10]),pdfPngChunk('IHDR',header),pdfPngChunk('IDAT',compressed),pdfPngChunk('IEND',new Uint8Array())]);
}
