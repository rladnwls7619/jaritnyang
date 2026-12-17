// Vercel serverless functions 공용 헬퍼 (파일명이 _로 시작해 라우트로 노출되지 않음)
// server.js의 Google Places 로직을 옮긴 것. 키는 서버 환경변수에서만 읽는다.

const FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location,places.types";

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(payload));
}

function getQuery(req) {
  if (req.query && typeof req.query === "object") return req.query;
  const url = new URL(req.url || "/", "http://localhost");
  return Object.fromEntries(url.searchParams.entries());
}

function clampDisplay(value, fallback, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, 1), max);
}

function getGoogleIncludedTypes(category) {
  if (category === "cafe") return ["cafe"];
  if (category === "food") return ["restaurant", "food"];
  if (category === "study") return ["library", "cafe"];
  return ["cafe", "restaurant"];
}

// 공통 처리: 메서드/키 확인 후 Google Places 호출, 실패 사유를 코드로 구분해 응답한다.
async function handlePlacesRequest(req, res, buildRequest) {
  if (req.method && req.method !== "GET") {
    res.setHeader("allow", "GET");
    sendJson(res, 405, { error: "method not allowed", code: "METHOD_NOT_ALLOWED" });
    return;
  }

  const built = buildRequest(getQuery(req));
  if (built.error) {
    sendJson(res, 400, built.error);
    return;
  }

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    sendJson(res, 503, {
      error: "GOOGLE_MAPS_API_KEY is not configured on the server",
      code: "GOOGLE_MAPS_API_KEY_MISSING",
      message:
        "Vercel 프로젝트 환경변수에 GOOGLE_MAPS_API_KEY를 설정하고 다시 배포하면 실제 가게 검색이 켜집니다.",
    });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const googleResponse = await fetch(built.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": FIELD_MASK,
      },
      body: JSON.stringify(built.body),
      signal: controller.signal,
    });
    const text = await googleResponse.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (!googleResponse.ok) {
      // 키 값 등 민감정보는 노출하지 않고 상태 코드만 전달한다.
      sendJson(res, 502, {
        error: "google places request failed",
        code: "GOOGLE_PLACES_UPSTREAM_ERROR",
        googleStatus: googleResponse.status,
        message:
          "Google Places 호출이 실패했어요. API 키의 Places API 활성화와 결제 설정을 확인해주세요.",
      });
      return;
    }
    sendJson(res, 200, { items: Array.isArray(body?.places) ? body.places : [] });
  } catch (error) {
    sendJson(res, 502, {
      error: "failed to call google places",
      code: error?.name === "AbortError" ? "GOOGLE_PLACES_TIMEOUT" : "GOOGLE_PLACES_NETWORK_ERROR",
    });
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { handlePlacesRequest, clampDisplay, getGoogleIncludedTypes };
