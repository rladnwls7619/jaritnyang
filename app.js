// ── 다이얼로그 닫기: 다른 코드 오류와 무관하게 가장 먼저 등록한다 ──
// (사파리에서 가입 화면이 안 닫히던 문제 대응: 핸들러가 파일 맨 끝에 있어
//  앞쪽 render() 등에서 오류가 나면 등록 자체가 안 될 수 있었다.)
(function registerDialogCloseHandlers() {
  // 구형 사파리 등 showModal/close가 없는 환경 폴백
  if (typeof HTMLDialogElement !== "undefined") {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    }
  }
  function closeDialog(dlg) {
    if (!dlg) return;
    try {
      if (dlg.open && typeof dlg.close === "function") dlg.close();
      else dlg.removeAttribute("open");
    } catch {
      dlg.removeAttribute("open");
    }
  }
  // 위임 방식이라 나중에 생긴 버튼에도 동작하고, 폼 검증(formnovalidate)과 무관하게 닫힌다.
  document.addEventListener("click", (event) => {
    const loginButton = event.target.closest?.("#seatGuestLoginButton");
    if (loginButton) {
      event.preventDefault();
      closeDialog(loginButton.closest("dialog"));
      const auth = document.querySelector("#authDialog");
      try { auth?.showModal(); } catch { auth?.setAttribute("open", ""); }
      return;
    }
    const btn = event.target.closest?.(".dialog-close");
    if (!btn) return;
    event.preventDefault();
    closeDialog(btn.closest("dialog"));
  }, true);
  document.querySelectorAll("dialog.dialog").forEach((dlg) => {
    // ESC 등 취소 이벤트를 막지 않는다 (preventDefault 하지 않음 = 기본 닫힘 허용)
    dlg.addEventListener("cancel", () => { dlg.returnValue = "cancel"; });
    // 다이얼로그 바깥(백드롭) 클릭 시 닫기
    dlg.addEventListener("click", (event) => {
      const r = dlg.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
        closeDialog(dlg);
      }
    });
  });
})();

// 하단 탭바 (모바일 앱 패턴) — 기존 화면 이동/계정 버튼 재사용
document.querySelectorAll(".tabbar-item").forEach((item) => {
  item.addEventListener("click", () => {
    document.querySelectorAll(".tabbar-item").forEach((el) => el.classList.toggle("is-active", el === item));
    const tab = item.dataset.tab;
    if (tab === "account") {
      document.querySelector("#accountButton")?.click();
      return;
    }
    const target =
      tab === "stores"
        ? document.querySelector("#storeList")?.closest("section") || document.querySelector("#storeList")
        : tab === "seat"
          ? document.querySelector(".detail-panel")
          : document.querySelector(".search-panel");
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

const SEAT_TYPES = {
  two: { label: "2인석", capacity: 2 },
  four: { label: "4인석", capacity: 4 },
  window: { label: "창가석", capacity: 2 },
  bar: { label: "바석", capacity: 1 },
  group: { label: "단체석", capacity: 6 },
  solo: { label: "1인석", capacity: 1 },
};
const STORAGE_KEY = "jaritnyang.mvp.v6";
const LEGACY_STORAGE_KEYS = ["jaritnyang.mvp.v5"];
const GOOGLE_PLACES_SEARCH_ENDPOINT = "/api/google-places-search";
const GOOGLE_PLACES_NEARBY_ENDPOINT = "/api/google-places-nearby";
const POINT_COOLDOWN_MS = 60 * 60 * 1000;
const TIMER_REFRESH_MS = 1000;
// ── 등급 · 스트릭 · 랭킹 ──
// 등급은 포인트와 제보 횟수를 모두 채워야 오른다 (포인트만 모아서는 못 오름).
const GRADES = [
  { name: "새끼냥", minPoints: 0, minReports: 0 },
  { name: "자리냥", minPoints: 50, minReports: 3 },
  { name: "골목대장냥", minPoints: 200, minReports: 15 },
  { name: "자릿냥 마스터", minPoints: 500, minReports: 40 },
];
// ── 광고 (애드센스 하단 배너) ──
// 기본값: 골목대장냥(GRADES index 2) 이상이면 광고를 숨긴다.
// 기준 등급은 내 계정 > 광고 설정에서 바꿀 수 있고, 이 기기(localStorage)에만 저장된다.
const ADSENSE_CLIENT_ID = "ca-pub-4403933447678778";
// AdSense에서 디스플레이 광고 단위를 만들면 그 슬롯 ID를 여기에 넣는다.
// 비어 있으면 클라이언트 ID만으로 요청한다 (자동 광고/디스플레이 기본 동작, 단위별 리포트 분리 안 됨).
const ADSENSE_AD_SLOT = "";
const AD_SETTINGS_KEY = "jaritnyang.adSettings.v1";
const DEFAULT_AD_HIDE_GRADE_INDEX = 2; // 골목대장냥
const AD_NEVER_HIDE_GRADE_INDEX = GRADES.length; // 이 값이면 어떤 등급도 숨기지 않음
let adSettings = loadAdSettings();
let adInitialized = false; // adsbygoogle push는 한 번만
let adUnfilled = false; // 심사 전·미게재면 빈 영역을 접어 레이아웃을 깨지 않는다
const REPORT_POINT_DAILY_CAP = 30; // 제보 포인트 하루 한도 (어뷰징 방지)
const REPORT_DEDUPE_MS = 30 * 60 * 1000; // 같은 좌석 같은 제보는 30분 내 중복 반영 안 함
const ACCURACY_CHECK_MS = 15 * 60 * 1000; // 제보 15분 뒤 상태와 비교해 신뢰 점수 반영
// 실제 데이터만 표시한다: Supabase에 등록된 매장과 Google Places 결과만 사용하고,
// 가짜 매장·가짜 좌석·가짜 랭킹은 만들지 않는다. 데이터가 없으면 빈 상태로 보여준다.
const FAKE_STORE_SOURCES = new Set(["jaritnyang-demo", "jaritnyang-seed", "demo", "seed"]);

const state = loadState();
let selectedStoreId = state.selectedStoreId || state.stores[0]?.id || null;
let pendingSeatId = null;
let seatEditMode = false;
let selectedSeatId = null;
let pendingStoreLocation = null;
let storeRegistrationInFlight = false;
function seatTypeOf(seat) { return SEAT_TYPES[seat?.type] ? seat.type : "two"; }
let isDatabaseConnected = false;
let locationRequestInFlight = false;
let seatSessionChannel = null;

const storeList = document.querySelector("#storeList");
const storeDetail = document.querySelector("#storeDetail");
const pointBalance = document.querySelector("#pointBalance");
const gradeBadge = document.querySelector("#gradeBadge");
const streakBadge = document.querySelector("#streakBadge");
const rankingTitle = document.querySelector("#rankingTitle");
const rankingList = document.querySelector("#rankingList");
const rankingMyRank = document.querySelector("#rankingMyRank");
const adBanner = document.querySelector("#adBanner");
const bottomAdSlot = document.querySelector("#bottomAdSlot");
const adHideGradeSelect = document.querySelector("#adHideGradeSelect");
const adSettingsStatus = document.querySelector("#adSettingsStatus");
const toast = document.querySelector("#toast");
let toastTimer = null;
const userStatus = document.querySelector("#userStatus");
const authButton = document.querySelector("#authButton");
const accountButton = document.querySelector("#accountButton");
const searchInput = document.querySelector("#searchInput");
const categoryFilter = document.querySelector("#categoryFilter");
const googleSearchButton = document.querySelector("#googleSearchButton");
const nearbyButton = document.querySelector("#nearbyButton");
const searchStatus = document.querySelector("#searchStatus");
const resetDemoButton = document.querySelector("#resetDemoButton");
const locateButton = document.querySelector("#locateButton");
const nearbyMapFrame = document.querySelector("#nearbyMapFrame");
const nearbyMapEmpty = document.querySelector("#nearbyMapEmpty");
const nearbyMapStatus = document.querySelector("#nearbyMapStatus");
const nearbyMapLink = document.querySelector("#nearbyMapLink");
const checkInDialog = document.querySelector("#checkInDialog");
const checkInForm = document.querySelector("#checkInForm");
const authDialog = document.querySelector("#authDialog");
const authForm = document.querySelector("#authForm");
const accountDialog = document.querySelector("#accountDialog");
const accountSummary = document.querySelector("#accountSummary");
const accountSessions = document.querySelector("#accountSessions");
const accountPoints = document.querySelector("#accountPoints");
const accountVisits = document.querySelector("#accountVisits");
const accountNameInput = document.querySelector("#accountNameInput");
const saveAccountButton = document.querySelector("#saveAccountButton");
const accountLogoutButton = document.querySelector("#accountLogoutButton");
const visitDialog = document.querySelector("#visitDialog");
const seatGuestDialog = document.querySelector("#seatGuestDialog");
const seatGuestTitle = document.querySelector("#seatGuestTitle");
const seatGuestInfo = document.querySelector("#seatGuestInfo");
const visitForm = document.querySelector("#visitForm");
const dialogTitle = document.querySelector("#dialogTitle");
const durationInput = document.querySelector("#durationInput");
const durationOutput = document.querySelector("#durationOutput");
const memoInput = document.querySelector("#memoInput");
const displayNameInput = document.querySelector("#displayNameInput");
const emailInput = document.querySelector("#emailInput");
const phoneInput = document.querySelector("#phoneInput");
const visitCodeInput = document.querySelector("#visitCodeInput");
const storeRegistrationDialog = document.querySelector("#storeRegistrationDialog");
const storeRegistrationForm = document.querySelector("#storeRegistrationForm");
const storeRegistrationLoginNotice = document.querySelector("#storeRegistrationLoginNotice");
const storeRegistrationLoginButton = document.querySelector("#storeRegistrationLoginButton");
const storeNameInput = document.querySelector("#storeNameInput");
const storeCategorySelect = document.querySelector("#storeCategorySelect");
const storeAddressInput = document.querySelector("#storeAddressInput");
const useCurrentLocationForStoreButton = document.querySelector("#useCurrentLocationForStoreButton");
const storeRegistrationLocationStatus = document.querySelector("#storeRegistrationLocationStatus");
const storeRegistrationStatus = document.querySelector("#storeRegistrationStatus");
const submitStoreRegistrationButton = document.querySelector("#submitStoreRegistration");

try { render(); } catch(e){ console.error(e); }
try { initializeDatabase(); } catch(e){ console.error(e); }
// 페이지가 열리면 현재 위치를 확인해 주변 매장을 지도에 바로 보여준다.
try { requestCurrentLocation({ auto: true }); } catch(e){ console.error(e); }
setInterval(tickLiveTimers, TIMER_REFRESH_MS);

searchInput.addEventListener("input", render);
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    searchGooglePlaces();
  }
});
categoryFilter.addEventListener("change", () => {
  render();
  if (state.userLocation) {
    updateNearbyMap(state.userLocation);
    void fetchNearbyStores(state.userLocation);
  }
});
googleSearchButton.addEventListener("click", searchGooglePlaces);
nearbyButton.addEventListener("click", findNearbyStores);
locateButton?.addEventListener("click", findNearbyStores);
document.addEventListener("click", (event) => {
  if (event.target.closest?.(".register-store-button")) openStoreRegistrationDialog();
});
storeRegistrationLoginButton?.addEventListener("click", () => {
  storeRegistrationDialog?.close();
  authDialog.showModal();
});
useCurrentLocationForStoreButton?.addEventListener("click", captureStoreLocation);
storeRegistrationForm?.addEventListener("submit", handleStoreRegistration);
authButton.addEventListener("click", async () => {
  if (state.currentUser) {
    await signOutCurrentUser();
    return;
  }
  authDialog.showModal();
});

accountButton.addEventListener("click", () => {
  void openAccountDialog();
});

adHideGradeSelect?.addEventListener("change", () => {
  const value = Number.parseInt(adHideGradeSelect.value, 10);
  adSettings.hideFromGradeIndex = normalizeAdHideGradeIndex(value);
  saveAdSettings();
  renderAdBanner();
  const threshold = adSettings.hideFromGradeIndex;
  showToast(
    threshold >= AD_NEVER_HIDE_GRADE_INDEX
      ? "광고 설정을 저장했어요 · 모든 등급에 광고가 표시돼요"
      : `광고 설정을 저장했어요 · ${GRADES[threshold].name} 이상은 광고가 숨겨져요`,
  );
});

saveAccountButton.addEventListener("click", () => {
  void saveAccountProfile();
});

accountLogoutButton.addEventListener("click", async () => {
  accountDialog.close();
  await signOutCurrentUser();
});
resetDemoButton.addEventListener("click", () => {
  // 내 포인트·제보 기록만 초기화한다. 실제 등록 매장 데이터는 지우지 않는다.
  const fresh = getInitialState();
  state.points = fresh.points;
  state.gamification = fresh.gamification;
  state.lastPointEarnedAt = fresh.lastPointEarnedAt;
  state.billingEvents = fresh.billingEvents;
  state.activeSeat = null;
  state.stores.forEach((store) => {
    store.seats.forEach((seat) => {
      if (seat.userToken === "me") {
        seat.status = "available";
        seat.startedAt = null;
        seat.expectedEndAt = null;
        seat.userToken = null;
        seat.memo = "";
        seat.verifiedAt = null;
      }
    });
  });
  saveState();
  searchStatus.textContent = "내 포인트와 제보 기록을 초기화했어요.";
  render();
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = emailInput.value.trim();
  const phone = phoneInput.value.trim();
  const contact = email || phone;
  if (!contact) {
    searchStatus.textContent = "이메일이나 전화번호 중 하나를 입력해주세요.";
    return;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    searchStatus.textContent = "이메일 형식을 확인해주세요.";
    return;
  }
  if (!email && phone.replace(/\D/g, "").length < 10) {
    searchStatus.textContent = "전화번호를 숫자 10자리 이상으로 입력해주세요.";
    return;
  }
  if (!window.JaritnyangDB?.isConfigured()) {
    searchStatus.textContent = "로그인 서버가 아직 연결되지 않았어요. 둘러보기는 로그인 없이 가능해요.";
    return;
  }
  try {
    await window.JaritnyangDB.signInWithOtp({ email, phone });
    searchStatus.textContent = email
      ? "로그인 메일을 보냈어요. 메일 링크를 누른 뒤 다시 자릿냥으로 돌아오세요."
      : "휴대폰으로 인증번호를 보냈어요.";
    authDialog.close();
  } catch (error) {
    console.warn(error);
    searchStatus.textContent = "로그인 메일을 보내지 못했어요. 이메일 주소를 확인하고 다시 시도해주세요.";
  }
});

document.querySelectorAll(".provider-button").forEach((button) => {
  button.addEventListener("click", async () => {
    const provider = button.dataset.provider;
    const label = provider === "kakao" ? "카카오톡" : "구글";
    if (!window.JaritnyangDB?.isConfigured()) {
      searchStatus.textContent = `${label} 로그인 서버가 아직 연결되지 않았어요.`;
      return;
    }
    try {
      await window.JaritnyangDB.signInWithOAuth(provider);
    } catch (error) {
      console.warn(error);
      searchStatus.textContent = `${label} 로그인을 시작하지 못했어요. 잠시 후 다시 시도해주세요.`;
    }
  });
});

visitForm.addEventListener("submit", (event) => {
  event.preventDefault();
  verifyCurrentVisit();
  visitDialog.close();
});

durationInput.addEventListener("input", () => {
  durationOutput.value = `${durationInput.value}분`;
});

checkInForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!pendingSeatId) return;

  const store = getSelectedStore();
  const seat = store?.seats.find((item) => item.id === pendingSeatId);
  if (!seat) return;
  if (seat.status === "occupied" && seat.userToken !== "me") {
    searchStatus.textContent = "방금 다른 분이 먼저 등록한 좌석이에요. 다른 좌석을 골라주세요.";
    checkInDialog.close();
    render();
    return;
  }

  const now = Date.now();
  const durationMinutes = Math.min(180, Math.max(15, Number(durationInput.value) || 60));
  const expectedEndAt = now + durationMinutes * 60 * 1000;

  if (state.activeSeat) {
    releaseCurrentSeat(false);
  }

  seat.status = "occupied";
  seat.startedAt = now;
  seat.expectedEndAt = expectedEndAt;
  seat.userToken = "me";
  seat.verifiedAt = null;
  seat.memo = memoInput.value.trim() || "이용 중";
  state.activeSeat = {
    storeId: store.id,
    seatId: seat.id,
    expectedEndAt,
  };
  void syncStartSeatSession(store, seat, expectedEndAt, seat.memo);
  store.activity = [
    `${formatClock(now)} ${seat.label} 이용 예정 시간이 ${durationMinutes}분으로 등록되었습니다.`,
    ...store.activity.filter((item) => !item.includes("아직 등록된")),
  ].slice(0, 5);
  recordReport({ type: "check-in", label: "자리 맡기 제보", store, seat, status: "occupied", points: 5 });

  saveState();
  checkInDialog.close();
  render();
});

// 좌석은 지어내지 않는다. 등록된 좌석 데이터가 없으면 빈 배열(=좌석 정보 없음)로 두고,
// 매장주가 편집 모드에서 직접 테이블을 추가했을 때만 좌석이 생긴다.
function createStore(id, name, category, address, note, lat = null, lng = null, source = "google-places") {
  return {
    id,
    externalId: null,
    source,
    adCampaign: null,
    name,
    category,
    address,
    roadAddress: address,
    lat,
    lng,
    googleMapsUrl: createGoogleMapsSearchUrl(name, address, lat, lng),
    googleMapsEmbedUrl: createGoogleMapsEmbedUrl(name, address, lat, lng),
    totalSeats: 0,
    note,
    seats: [],
    floorPlanImage: null,
    activity: [],
  };
}

function isRealStore(store) {
  return Boolean(store && store.name && !FAKE_STORE_SOURCES.has(store.source));
}

function isPersistableStore(store) {
  return Boolean(
    isRealStore(store) &&
      (store.registeredByMe || store.localOnly || (Array.isArray(store.seats) && store.seats.length > 0)),
  );
}

function getSeatPosition(index, columns, rows) {
  const column = index % columns;
  const row = Math.floor(index / columns);
  const xGap = columns <= 1 ? 0 : 76 / (columns - 1);
  const yGap = rows <= 1 ? 0 : 66 / (rows - 1);
  return {
    x: Math.round(12 + column * xGap),
    y: Math.round(17 + row * yGap),
  };
}

function getInitialState() {
  return {
    points: 0,
    gamification: createGamificationState(),
    lastPointEarnedAt: null,
    currentUser: null,
    billingEvents: [],
    activeSeat: null,
    selectedStoreId: null,
    userLocation: null,
    stores: [],
  };
}

function loadState() {
  const base = getInitialState();
  let parsed = null;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) parsed = JSON.parse(saved);
  } catch { parsed = null; }

  // 옛 버전(v5)에는 가짜 매장이 들어 있어 매장은 버리고, 내 포인트·기록만 이어받는다.
  if (!parsed) {
    for (const key of LEGACY_STORAGE_KEYS) {
      try {
        const legacy = localStorage.getItem(key);
        if (legacy) { parsed = JSON.parse(legacy); break; }
      } catch { /* 무시 */ }
    }
    if (parsed) parsed.stores = [];
  }
  if (!parsed || typeof parsed !== "object") return base;

  base.points = Number.isFinite(parsed.points) ? Math.max(0, parsed.points) : 0;
  base.gamification = normalizeGamification(parsed.gamification);
  base.lastPointEarnedAt = Number.isFinite(parsed.lastPointEarnedAt) ? parsed.lastPointEarnedAt : null;
  // 가짜(데모) 계정은 이어받지 않는다. 실제 Supabase 계정만 유지한다.
  base.currentUser = parsed.currentUser?.supabase ? parsed.currentUser : null;
  base.billingEvents = Array.isArray(parsed.billingEvents) ? parsed.billingEvents : [];
  base.userLocation =
    parsed.userLocation && Number.isFinite(parsed.userLocation.lat) && Number.isFinite(parsed.userLocation.lng)
      ? parsed.userLocation
      : null;
  // 저장된 매장은 실제 출처이면서 사용자가 직접 좌석을 등록한 경우만 복원한다.
  // (구글 검색 결과 자체는 매번 새로 받아오고, 지어낸 좌석은 저장하지 않는다.)
  base.stores = (Array.isArray(parsed.stores) ? parsed.stores : []).filter(isPersistableStore);
  base.stores.forEach(ensureStoreShape);
  base.selectedStoreId = base.stores.some((store) => store.id === parsed.selectedStoreId)
    ? parsed.selectedStoreId
    : base.stores[0]?.id || null;
  base.activeSeat =
    parsed.activeSeat &&
    base.stores.some(
      (store) =>
        store.id === parsed.activeSeat.storeId &&
        store.seats.some((seat) => seat.id === parsed.activeSeat.seatId && seat.userToken === "me"),
    )
      ? parsed.activeSeat
      : null;
  return base;
}

function saveState() {
  state.selectedStoreId = selectedStoreId;
  // 직접 등록한 매장과 좌석이 등록된 실제 매장만 저장한다. 검색 결과 목록은 저장하지 않는다.
  const persistable = {
    ...state,
    stores: state.stores.filter(isPersistableStore),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persistable));
  } catch (error) {
    console.warn("상태 저장 실패, 좌석도 사진 없이 재시도합니다.", error);
    try {
      const slim = cloneData(persistable);
      slim.stores.forEach((store) => { store.floorPlanImage = null; });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
      searchStatus.textContent = "사진이 커서 좌석도 사진은 저장하지 못했어요. 다른 정보는 저장됐습니다.";
    } catch (retryError) {
      console.warn(retryError);
    }
  }
}

async function initializeDatabase() {
  const db = window.JaritnyangDB;
  if (!db?.isConfigured()) return;

  try {
    db.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        state.currentUser = null;
        state.activeSeat = null;
        saveState();
        render();
        return;
      }

      if (session?.user) {
        applySupabaseUser(session.user);
        void db.upsertProfile(session.user);
        void refreshStoresFromDatabase({ silent: true });
      }
    });

    const user = await db.getCurrentUser();
    if (user) {
      applySupabaseUser(user);
      await db.upsertProfile(user);
    }

    await refreshStoresFromDatabase();
    isDatabaseConnected = true;

    seatSessionChannel = db.subscribeToSeatSessions(() => {
      void refreshStoresFromDatabase({ silent: true });
    });
  } catch (error) {
    console.warn(error);
    isDatabaseConnected = false;
    if (!state.userLocation) {
      searchStatus.textContent = "등록 매장 정보를 불러오지 못했어요. 현재 위치 지도부터 확인해보세요.";
    }
  }
}

async function refreshStoresFromDatabase(options = {}) {
  const db = window.JaritnyangDB;
  if (!db?.isConfigured()) return false;

  const dbStores = (await db.loadStores()).filter(isRealStore);
  if (!dbStores.length) {
    // 등록된 실제 매장이 없으면 가짜로 채우지 않고 빈 상태를 유지한다.
    if (!options.silent && !state.stores.length && !state.userLocation) {
      searchStatus.textContent = "아직 자릿냥에 등록된 매장이 없어요. 현재 위치 주변 매장을 지도에서 먼저 확인해보세요.";
    }
    return false;
  }

  // Supabase에 실제 등록된 매장을 우선 표시하고, 구글 검색 결과는 그 뒤에 붙인다.
  const dbExternalIds = new Set(dbStores.map((store) => store.externalId).filter(Boolean));
  const localStores = state.stores.filter(
    (store) => store.localOnly && !dbStores.some((dbStore) => dbStore.id === store.id),
  );
  const googleStores = state.stores.filter(
    (store) => store.source === "google-places" && !(store.externalId && dbExternalIds.has(store.externalId)),
  );
  state.stores = [...dbStores, ...localStores, ...googleStores];
  if (state.userLocation) sortStoresByDistance(state.userLocation);
  const selectedExists = state.stores.some((store) => store.id === selectedStoreId);
  selectedStoreId = selectedExists ? selectedStoreId : dbStores[0].id;
  const mySeat = findMyActiveSeat();
  if (mySeat) {
    state.activeSeat = {
      storeId: mySeat.store.id,
      seatId: mySeat.seat.id,
      expectedEndAt: mySeat.seat.expectedEndAt,
      remoteSessionId: mySeat.seat.remoteSessionId,
    };
  }
  saveState();
  render();
  return true;
}

function applySupabaseUser(user) {
  const provider = user.app_metadata?.provider || (user.phone ? "phone" : "email");
  state.currentUser = {
    id: user.id,
    method: provider,
    name: user.user_metadata?.name || user.email || user.phone || "Jaritnyang user",
    contact: user.email || user.phone || "",
    signedInAt: user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : Date.now(),
    supabase: true,
  };
  saveState();
}

async function signOutCurrentUser() {
  if (window.JaritnyangDB?.isConfigured()) {
    await window.JaritnyangDB.signOut();
  }
  state.currentUser = null;
  state.activeSeat = null;
  saveState();
  render();
}

async function openAccountDialog() {
  if (!state.currentUser) {
    authDialog.showModal();
    return;
  }

  accountNameInput.value = state.currentUser.name || "";
  syncAdSettingsControl();
  renderAccountDialog(getLocalAccountData());
  accountDialog.showModal();

  const db = window.JaritnyangDB;
  if (!db?.isConfigured() || !state.currentUser.supabase) return;

  try {
    const data = await db.loadAccountData();
    renderAccountDialog(data);
  } catch (error) {
    console.warn(error);
    accountSessions.innerHTML = '<p class="empty-state">계정 정보를 불러오지 못했어요. Supabase 권한 설정을 확인해주세요.</p>';
  }
}

function renderAccountDialog(data) {
  const user = state.currentUser;
  const profile = data.profile || {};
  const pointBalanceValue = profile.point_balance ?? state.points ?? 0;
  const gamification = ensureGamification();
  const grade = getGradeInfo(pointBalanceValue, gamification.reportCount);
  const streak = getStreakInfo(gamification.reportDates);
  const trust = getTrustInfo();
  accountNameInput.value = profile.display_name || user.name || "";
  accountSummary.innerHTML = `
    <div class="account-metric">
      <span>로그인 방식</span>
      <strong>${getAuthMethodLabel(user.method)}</strong>
    </div>
    <div class="account-metric">
      <span>계정</span>
      <strong>${escapeHtml(user.contact || "연결됨")}</strong>
    </div>
    <div class="account-metric">
      <span>포인트</span>
      <strong>${pointBalanceValue}P</strong>
    </div>
    <div class="account-metric">
      <span>등급</span>
      <strong><span class="grade-chip" data-grade="${grade.index}">${grade.name}</span></strong>
    </div>
    <div class="account-metric">
      <span>연속 제보</span>
      <strong>${streak.current}일</strong>
      <small>최고 ${streak.best}일${streak.reportedToday ? " · 오늘 제보 완료" : " · 오늘 제보하면 이어져요"}</small>
    </div>
    <div class="account-metric">
      <span>제보 횟수</span>
      <strong>${gamification.reportCount}회</strong>
    </div>
    <div class="account-metric">
      <span>신뢰 점수</span>
      <strong>${trust.measured ? `${trust.score}%` : "측정 중"}</strong>
      <small>${trust.measured ? `일치 ${trust.confirmed}/${trust.total}` : "제보 15분 뒤부터 반영"}${trust.pending ? ` · 확인 대기 ${trust.pending}건` : ""}</small>
    </div>
    <div class="account-metric">
      <span>동네 순위</span>
      <strong>아직 없음</strong>
      <small>실제 이용자 랭킹 데이터가 쌓이면 표시돼요</small>
    </div>
    <div class="account-metric grade-progress">
      <span>다음 등급</span>
      <strong>${formatGradeProgress(grade)}</strong>
      <div class="progress-bar" role="progressbar" aria-valuenow="${grade.progress}" aria-valuemin="0" aria-valuemax="100" aria-label="다음 등급 진행률"><i style="width:${grade.progress}%"></i></div>
      <small>진행률 ${grade.progress}% · 포인트와 제보 횟수를 모두 채워야 올라요</small>
    </div>
  `;
  accountSessions.innerHTML = renderAccountItems(
    data.sessions,
    (session) => `${getSessionStatusLabel(session.status)} · ${formatDateTime(session.created_at || session.startedAt)} · ${session.memo || "좌석 이용"}`,
    "아직 좌석 이용 기록이 없어요.",
  );
  accountPoints.innerHTML = renderAccountItems(
    data.pointEvents,
    (event) => `${event.amount > 0 ? "+" : ""}${event.amount}P · ${event.reason || "point"} · ${formatDateTime(event.created_at)}`,
    "아직 포인트 기록이 없어요.",
  );
  accountVisits.innerHTML = renderAccountItems(
    [...data.verifiedVisits, ...data.billingEvents],
    (item) =>
      item.amount !== undefined
        ? `${formatCurrency(item.amount)} · ${item.reason || "billing"} · ${formatDateTime(item.created_at)}`
        : `${item.verification_method || "visit"} 인증 · ${formatDateTime(item.verified_at || item.created_at)}`,
    "아직 방문/광고 기록이 없어요.",
  );
}

function renderAccountItems(items = [], formatter, emptyText) {
  if (!items.length) return `<p class="empty-state">${emptyText}</p>`;
  return items
    .slice(0, 8)
    .map((item) => `<div class="account-list-item">${escapeHtml(formatter(item))}</div>`)
    .join("");
}

function getLocalAccountData() {
  const active = state.activeSeat;
  const activeStore = active ? state.stores.find((store) => store.id === active.storeId) : null;
  const activeSeat = activeStore?.seats.find((seat) => seat.id === active.seatId);
  return {
    profile: {
      display_name: state.currentUser?.name,
      point_balance: state.points,
      trust_score: 70,
    },
    sessions: activeSeat
      ? [
          {
            status: "active",
            memo: `${activeStore.name} · ${activeSeat.label}`,
            startedAt: activeSeat.startedAt,
          },
        ]
      : [],
    pointEvents: ensureGamification().pointHistory.length
      ? ensureGamification().pointHistory
      : state.points
        ? [{ amount: state.points, reason: "기존 보유 포인트", created_at: state.currentUser?.signedInAt }]
        : [],
    verifiedVisits: [],
    billingEvents: state.billingEvents || [],
  };
}

async function saveAccountProfile() {
  if (!state.currentUser) return;
  const displayName = accountNameInput.value.trim() || "자릿냥이";
  state.currentUser.name = displayName;
  saveState();
  render();

  const db = window.JaritnyangDB;
  if (db?.isConfigured() && state.currentUser.supabase) {
    try {
      await db.updateProfile({ displayName });
      searchStatus.textContent = "계정 닉네임이 저장되었습니다.";
    } catch (error) {
      console.warn(error);
      searchStatus.textContent = "닉네임은 화면에 저장됐지만 Supabase 저장은 실패했어요.";
    }
  } else {
    searchStatus.textContent = "닉네임이 이 기기에 저장되었습니다.";
  }

  await openAccountDialog();
}

function findMyActiveSeat() {
  for (const store of state.stores) {
    const seat = store.seats.find((item) => item.userToken === "me" && item.status === "occupied");
    if (seat) return { store, seat };
  }
  return null;
}

async function syncStartSeatSession(store, seat, expectedEndAt, memo) {
  const db = window.JaritnyangDB;
  if (!db?.isConfigured()) return;

  try {
    const session = await db.startSeatSession({
      storeId: store.id,
      seatId: seat.id,
      expectedEndAt: new Date(expectedEndAt).toISOString(),
      memo,
    });
    seat.remoteSessionId = session.id;
    if (state.activeSeat?.seatId === seat.id) state.activeSeat.remoteSessionId = session.id;
    saveState();
  } catch (error) {
    console.warn(error);
    searchStatus.textContent = "Seat was saved locally, but DB sync needs a real Supabase login.";
  }
}

async function syncEndSeatSession(sessionId) {
  const db = window.JaritnyangDB;
  if (!db?.isConfigured() || !sessionId) return;

  try {
    await db.endSeatSession(sessionId);
  } catch (error) {
    console.warn(error);
    searchStatus.textContent = "Seat was released locally, but DB sync did not finish.";
  }
}

async function syncVerifiedVisit(store, seat) {
  const db = window.JaritnyangDB;
  if (!db?.isConfigured()) return;

  try {
    await db.verifyVisit({
      storeId: store.id,
      sessionId: seat.remoteSessionId || state.activeSeat?.remoteSessionId || null,
      method: "receipt_code",
    });
  } catch (error) {
    console.warn(error);
    searchStatus.textContent = "Visit was verified locally, but DB sync needs a real Supabase login.";
  }
}

// ── 현재 위치 · 구글 지도 · Places 연동 ──
// 지도 표시는 API 키 없이 구글 지도 임베드(output=embed)로 현재 위치 주변 매장 핀을 보여준다.
// 매장 목록·좌석 연동은 서버의 GOOGLE_MAPS_API_KEY가 설정되면 /api/google-places-* 로 자동 활성화된다.

function getNearbySearchQuery() {
  return { all: "카페 음식점", cafe: "카페", food: "음식점", study: "스터디카페" }[categoryFilter.value] || "카페 음식점";
}

// 키 없는 구글 지도 임베드: 검색어 + 중심 좌표(ll)를 주면 주변 매장 핀이 표시된다.
function createNearbyMapEmbedUrl(location, query = getNearbySearchQuery()) {
  const params = new URLSearchParams({
    q: query,
    ll: `${location.lat},${location.lng}`,
    z: "15",
    output: "embed",
  });
  return `https://maps.google.com/maps?${params.toString()}`;
}

function createNearbyMapLinkUrl(location, query = getNearbySearchQuery()) {
  return `https://www.google.com/maps/search/${encodeURIComponent(query)}/@${location.lat},${location.lng},15z`;
}

function updateNearbyMap(location, statusText) {
  if (!nearbyMapFrame || !location) return;
  const query = getNearbySearchQuery();
  const embedUrl = createNearbyMapEmbedUrl(location, query);
  if (nearbyMapFrame.dataset.embedUrl !== embedUrl) {
    nearbyMapFrame.src = embedUrl;
    nearbyMapFrame.dataset.embedUrl = embedUrl;
  }
  nearbyMapFrame.hidden = false;
  if (nearbyMapEmpty) nearbyMapEmpty.hidden = true;
  if (nearbyMapLink) nearbyMapLink.href = createNearbyMapLinkUrl(location, query);
  if (nearbyMapStatus && statusText) nearbyMapStatus.textContent = statusText;
}

// 목록에서 매장을 고르면 지도도 그 매장 위치로 맞춘다 (목록↔지도 연동).
function focusNearbyMapOnStore(store) {
  if (!nearbyMapFrame || !store) return;
  const embedUrl = createGoogleMapsEmbedUrl(store.name, store.address, store.lat, store.lng);
  nearbyMapFrame.src = embedUrl;
  nearbyMapFrame.dataset.embedUrl = embedUrl;
  nearbyMapFrame.hidden = false;
  if (nearbyMapEmpty) nearbyMapEmpty.hidden = true;
  if (nearbyMapLink) nearbyMapLink.href = store.googleMapsUrl;
  if (nearbyMapStatus) {
    nearbyMapStatus.textContent = `${store.name} 위치를 지도에 표시했어요. 내 주변 전체를 보려면 현재 위치 찾기를 눌러주세요.`;
  }
}

function requestCurrentLocation({ auto = false } = {}) {
  if (locationRequestInFlight) return;
  if (!navigator.geolocation) {
    const message = "이 브라우저에서는 위치 확인을 사용할 수 없어요. 동네 이름으로 검색해보세요.";
    searchStatus.textContent = message;
    if (nearbyMapStatus) nearbyMapStatus.textContent = message;
    return;
  }
  locationRequestInFlight = true;
  nearbyButton.disabled = true;
  if (locateButton) locateButton.disabled = true;
  if (!auto) searchStatus.textContent = "현재 위치를 확인하는 중입니다.";
  if (nearbyMapStatus) nearbyMapStatus.textContent = "현재 위치를 확인하는 중이에요. 위치 권한을 허용해주세요.";

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      locationRequestInFlight = false;
      nearbyButton.disabled = false;
      if (locateButton) locateButton.disabled = false;
      const location = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      state.userLocation = location;
      // 지도는 키 없이 즉시 표시하고, 목록 연동은 Places API로 시도한다.
      updateNearbyMap(location, "현재 위치 주변 매장을 지도에 표시했어요. 목록 연동을 확인하는 중이에요.");
      sortStoresByDistance(location);
      saveState();
      render();
      await fetchNearbyStores(location);
    },
    (geoError) => {
      locationRequestInFlight = false;
      nearbyButton.disabled = false;
      if (locateButton) locateButton.disabled = false;
      const message =
        geoError?.code === 1
          ? "위치 권한이 꺼져 있어요. 사파리 주소창의 '가' 버튼 → 웹사이트 설정에서 위치를 허용한 뒤 현재 위치 찾기를 눌러주세요."
          : geoError?.code === 3
            ? "위치를 확인하는 데 시간이 오래 걸려요. 현재 위치 찾기를 다시 눌러주세요."
            : "현재 위치를 확인하지 못했어요. 동네 이름으로 검색하거나 현재 위치 찾기를 다시 눌러주세요.";
      searchStatus.textContent = message;
      if (nearbyMapStatus) nearbyMapStatus.textContent = message;
      // 저장된 이전 위치가 있으면 그 기준으로라도 지도를 보여준다.
      if (state.userLocation) updateNearbyMap(state.userLocation);
    },
    { enableHighAccuracy: true, maximumAge: 60000, timeout: 10000 },
  );
}

function findNearbyStores() {
  requestCurrentLocation();
}

// Places API 호출: 실패 사유(키 없음/서버 없음/결과 없음)를 구분해 안내할 수 있게 코드로 던진다.
async function fetchPlacesItems(url) {
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error("PLACES_NETWORK_ERROR");
  }
  let data = null;
  try { data = await response.json(); } catch { /* JSON이 아니면 아래 상태 코드로 처리 */ }
  if (!response.ok) {
    throw new Error(data?.code || (response.status === 404 ? "PLACES_API_NOT_FOUND" : `PLACES_HTTP_${response.status}`));
  }
  return Array.isArray(data?.items) ? data.items : [];
}

function getPlacesFallbackMessage(error, context) {
  const code = error?.message || "";
  if (code === "GOOGLE_MAPS_API_KEY_MISSING") {
    return context === "nearby"
      ? "지도의 매장 핀은 바로 확인할 수 있어요. 다만 아래 목록·좌석 연동은 서버에 GOOGLE_MAPS_API_KEY가 설정돼야 켜져요. 키가 생기면 자동으로 연동됩니다."
      : "지도에서 검색 결과를 바로 확인할 수 있어요. 목록 연동은 서버에 GOOGLE_MAPS_API_KEY가 설정돼야 켜져요.";
  }
  if (code === "EMPTY_NEARBY") {
    return "반경 1.2km 안에서 목록으로 불러올 가게가 없어요. 지도 핀과 구글맵 링크로 주변을 확인해보세요.";
  }
  if (code === "PLACES_API_NOT_FOUND") {
    return "가게 검색 서버(/api)를 찾지 못했어요. 지도 핀으로 주변 매장을 먼저 확인해주세요.";
  }
  return "가게 목록 연동에 연결하지 못했어요. 지도 핀으로 주변 매장을 먼저 확인해주세요.";
}

async function fetchNearbyStores(location) {
  try {
    const category = categoryFilter.value;
    const items = await fetchPlacesItems(
      `${GOOGLE_PLACES_NEARBY_ENDPOINT}?lat=${location.lat}&lng=${location.lng}&category=${category}&display=10`,
    );
    const stores = items.map(normalizeGoogleStore);
    if (!stores.length) throw new Error("EMPTY_NEARBY");
    stores.forEach((store) => {
      store.distanceKm =
        store.lat && store.lng
          ? calculateDistanceKm(location.lat, location.lng, store.lat, store.lng)
          : null;
    });
    mergeStores(stores);
    sortStoresByDistance(location);
    if (!state.stores.some((store) => store.id === selectedStoreId)) {
      selectedStoreId = state.stores[0]?.id || null;
    }
    const message = `현재 위치 주변 매장 ${stores.length}곳을 목록에 불러왔어요. 좌석 현황은 등록된 매장만 표시돼요.`;
    searchStatus.textContent = message;
    if (nearbyMapStatus) nearbyMapStatus.textContent = message;
  } catch (error) {
    // 키가 없어도 지도는 이미 표시된 상태다. 목록만 비워 두고 사유를 명확히 알린다.
    const message = getPlacesFallbackMessage(error, "nearby");
    searchStatus.textContent = message;
    if (nearbyMapStatus) nearbyMapStatus.textContent = message;
  } finally {
    saveState();
    render();
  }
}

async function searchGooglePlaces() {
  const query = buildGoogleQuery();
  if (!query) {
    searchStatus.textContent = "검색어를 입력하면 지도와 목록에서 매장을 찾을 수 있어요.";
    return;
  }

  googleSearchButton.disabled = true;
  searchStatus.textContent = `"${query}" 기준으로 매장을 확인하는 중입니다.`;
  // 키가 없어도 지도 임베드 검색으로 실제 매장 핀은 바로 보여준다.
  if (nearbyMapFrame) {
    const center = state.userLocation;
    const embedUrl = center
      ? createNearbyMapEmbedUrl(center, query)
      : `https://maps.google.com/maps?${new URLSearchParams({ q: query, z: "14", output: "embed" }).toString()}`;
    nearbyMapFrame.src = embedUrl;
    nearbyMapFrame.dataset.embedUrl = embedUrl;
    nearbyMapFrame.hidden = false;
    if (nearbyMapEmpty) nearbyMapEmpty.hidden = true;
    if (nearbyMapLink) {
      nearbyMapLink.href = center
        ? createNearbyMapLinkUrl(center, query)
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
    }
    if (nearbyMapStatus) nearbyMapStatus.textContent = `"${query}" 검색 결과를 지도에 표시했어요.`;
  }

  try {
    const items = await fetchPlacesItems(
      `${GOOGLE_PLACES_SEARCH_ENDPOINT}?query=${encodeURIComponent(query)}&display=8`,
    );
    const stores = items.map(normalizeGoogleStore);
    if (!stores.length) {
      searchStatus.textContent = "목록으로 불러올 검색 결과가 없어요. 지도 핀으로 확인해보세요.";
      return;
    }
    if (state.userLocation) {
      stores.forEach((store) => {
        store.distanceKm =
          store.lat && store.lng
            ? calculateDistanceKm(state.userLocation.lat, state.userLocation.lng, store.lat, store.lng)
            : null;
      });
    }
    mergeStores(stores);
    selectedStoreId = stores[0].id;
    saveState();
    searchStatus.textContent =
      `검색 결과 ${stores.length}곳을 목록에 불러왔어요. 좌석 현황은 등록된 매장만 표시돼요.`;
    render();
  } catch (error) {
    searchStatus.textContent = getPlacesFallbackMessage(error, "search");
  } finally {
    googleSearchButton.disabled = false;
  }
}

function buildGoogleQuery() {
  const query = searchInput.value.trim();
  const category = categoryFilter.value;
  const categoryText = {
    all: "",
    cafe: "카페",
    food: "음식점",
    study: "스터디카페",
  }[category];
  return [query, categoryText].filter(Boolean).join(" ").trim();
}

function normalizeGoogleStore(item) {
  const name = item.displayName?.text || item.name || "이름 없는 장소";
  const address = item.formattedAddress || item.shortFormattedAddress || "주소 정보 없음";
  const category = inferCategory(`${(item.types || []).join(" ")} ${name}`);
  const lat = item.location?.latitude || null;
  const lng = item.location?.longitude || null;
  const seed = hashText(`${item.id}-${name}-${address}`);
  // 좌석 수·현황은 지어내지 않는다. 등록 데이터가 없으면 "좌석 정보 없음"으로 표시한다.
  const store = createStore(
    `google-${seed}`,
    name,
    category,
    address,
    getGoogleTypeLabel(item.types) || "구글 지도에서 찾은 매장",
    lat,
    lng,
    "google-places",
  );
  store.externalId = item.id || `${lat}-${lng}`;
  store.roadAddress = address;
  store.googleMapsUrl = createGoogleMapsSearchUrl(name, address, lat, lng, item.id);
  store.googleMapsEmbedUrl = createGoogleMapsEmbedUrl(name, address, lat, lng);
  store.activity = [];
  ensureStoreShape(store);
  return store;
}

function mergeStores(stores) {
  stores.forEach((store) => {
    const existingIndex = state.stores.findIndex(
      (item) => item.externalId && item.externalId === store.externalId,
    );
    if (existingIndex >= 0) {
      const existing = state.stores[existingIndex];
      // 자릿냥에 등록된 매장(Supabase)의 좌석 데이터가 구글 결과보다 우선한다.
      if (existing.source !== "google-places") return;
      state.stores[existingIndex] = {
        ...existing,
        ...store,
        seats: existing.seats,
        totalSeats: existing.seats.length,
        activity: existing.activity,
        floorPlanImage: existing.floorPlanImage,
      };
    } else {
      state.stores.push(store);
    }
  });
  // 등록 매장 우선, 그다음 거리순
  state.stores.sort((a, b) => {
    const aRank = a.source === "google-places" ? 1 : 0;
    const bRank = b.source === "google-places" ? 1 : 0;
    return aRank - bRank || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  });
}


// ── 매장 등록 ──
// 로그인 상태면 Supabase stores 저장을 먼저 시도하고, 실패하거나 비로그인이면
// 이 기기에 로컬 저장해 바로 좌석 배치까지 이어갈 수 있게 한다.
function openStoreRegistrationDialog() {
  if (!storeRegistrationDialog) return;
  pendingStoreLocation = null;
  if (storeRegistrationStatus) storeRegistrationStatus.textContent = "";
  if (storeRegistrationLocationStatus) {
    storeRegistrationLocationStatus.textContent =
      "매장에 있을 때 현재 위치로 좌표를 잡으면 지도에 정확히 표시돼요. 좌표 없이 주소만으로도 등록할 수 있어요.";
  }
  if (storeCategorySelect && ["cafe", "food", "study"].includes(categoryFilter.value)) {
    storeCategorySelect.value = categoryFilter.value;
  }
  updateStoreRegistrationLoginNotice();
  try { storeRegistrationDialog.showModal(); } catch { storeRegistrationDialog.setAttribute("open", ""); }
  window.setTimeout(() => storeNameInput?.focus(), 50);
}

function updateStoreRegistrationLoginNotice() {
  if (!storeRegistrationLoginNotice) return;
  storeRegistrationLoginNotice.hidden = Boolean(state.currentUser);
}

function captureStoreLocation() {
  if (!navigator.geolocation) {
    if (storeRegistrationLocationStatus) {
      storeRegistrationLocationStatus.textContent = "이 브라우저에서는 위치 확인을 사용할 수 없어요. 주소만으로 등록해주세요.";
    }
    return;
  }
  if (useCurrentLocationForStoreButton) useCurrentLocationForStoreButton.disabled = true;
  if (storeRegistrationLocationStatus) {
    storeRegistrationLocationStatus.textContent = "현재 위치를 확인하는 중이에요. 위치 권한을 허용해주세요.";
  }
  navigator.geolocation.getCurrentPosition(
    (position) => {
      pendingStoreLocation = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      state.userLocation = pendingStoreLocation;
      if (useCurrentLocationForStoreButton) useCurrentLocationForStoreButton.disabled = false;
      if (storeRegistrationLocationStatus) {
        storeRegistrationLocationStatus.textContent =
          `좌표를 잡았어요 (${pendingStoreLocation.lat.toFixed(5)}, ${pendingStoreLocation.lng.toFixed(5)}). 등록하면 이 위치로 지도에 표시돼요.`;
      }
      updateNearbyMap(pendingStoreLocation, "등록할 매장의 현재 위치를 지도에 표시했어요.");
      saveState();
    },
    (geoError) => {
      if (useCurrentLocationForStoreButton) useCurrentLocationForStoreButton.disabled = false;
      if (storeRegistrationLocationStatus) {
        storeRegistrationLocationStatus.textContent =
          geoError?.code === 1
            ? "위치 권한이 꺼져 있어요. 사파리 주소창의 '가' 버튼 → 웹사이트 설정에서 위치를 허용하거나, 주소만으로 등록해주세요."
            : "현재 위치를 확인하지 못했어요. 주소만으로 등록하거나 다시 시도해주세요.";
      }
    },
    { enableHighAccuracy: true, maximumAge: 60000, timeout: 10000 },
  );
}

function normalizeStoreIdentity(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

async function handleStoreRegistration(event) {
  event.preventDefault();
  if (storeRegistrationInFlight) return;

  const name = storeNameInput?.value.trim() || "";
  const category = storeCategorySelect?.value || "cafe";
  const address = storeAddressInput?.value.trim() || "";
  if (!name || !address) {
    if (storeRegistrationStatus) storeRegistrationStatus.textContent = "매장 이름과 주소를 입력해주세요.";
    (!name ? storeNameInput : storeAddressInput)?.focus();
    return;
  }

  const existing = state.stores.find(
    (store) =>
      store.source !== "google-places" &&
      normalizeStoreIdentity(store.name) === normalizeStoreIdentity(name) &&
      normalizeStoreIdentity(store.address) === normalizeStoreIdentity(address),
  );
  const googleMatch = state.stores.find(
    (store) =>
      store.source === "google-places" &&
      normalizeStoreIdentity(store.name) === normalizeStoreIdentity(name) &&
      normalizeStoreIdentity(store.address) === normalizeStoreIdentity(address),
  );
  const lat = pendingStoreLocation?.lat ?? existing?.lat ?? googleMatch?.lat ?? null;
  const lng = pendingStoreLocation?.lng ?? existing?.lng ?? googleMatch?.lng ?? null;

  let store = existing || createStore(
    `local-store-${Date.now()}`,
    name,
    category,
    address,
    "자릿냥에 등록된 매장",
    lat,
    lng,
    "manual",
  );
  store.name = name;
  store.category = category;
  store.address = address;
  store.roadAddress = address;
  store.lat = lat;
  store.lng = lng;
  store.registeredByMe = true;
  store.googleMapsUrl = createGoogleMapsSearchUrl(name, address, lat, lng);
  store.googleMapsEmbedUrl = createGoogleMapsEmbedUrl(name, address, lat, lng);
  ensureStoreShape(store);

  let savedToServer = Boolean(existing && !existing.localOnly && existing.source !== "google-places");
  let localReason = state.currentUser ? "server" : "login";

  storeRegistrationInFlight = true;
  if (submitStoreRegistrationButton) {
    submitStoreRegistrationButton.disabled = true;
    submitStoreRegistrationButton.textContent = "등록 중…";
  }
  if (storeRegistrationStatus) {
    storeRegistrationStatus.textContent = state.currentUser
      ? "매장을 서버에 저장하는 중이에요."
      : "로그인하지 않아 이 기기에 먼저 저장할게요.";
  }

  try {
    if (!savedToServer && state.currentUser && window.JaritnyangDB?.isConfigured() && window.JaritnyangDB.createStore) {
      const savedStore = await window.JaritnyangDB.createStore({
        name,
        category,
        address,
        lat,
        lng,
        externalId: googleMatch?.externalId || null,
      });
      // 이미 배치한 좌석·사진·활동 기록은 서버 매장 정보에 이어 붙인다.
      savedStore.seats = store.seats;
      savedStore.floorPlanImage = store.floorPlanImage;
      savedStore.activity = store.activity;
      savedStore.registeredByMe = true;
      savedStore.localOnly = false;
      ensureStoreShape(savedStore);
      store = savedStore;
      savedToServer = true;
    }
  } catch (error) {
    console.warn("매장 서버 저장 실패, 로컬 저장으로 이어갑니다.", error);
    localReason = "server";
  } finally {
    storeRegistrationInFlight = false;
    if (submitStoreRegistrationButton) {
      submitStoreRegistrationButton.disabled = false;
      submitStoreRegistrationButton.textContent = "등록하고 좌석 배치하기";
    }
  }

  store.localOnly = !savedToServer;
  store.activity = [
    `${formatClock(Date.now())} ${name} 매장이 등록되었습니다. 실제 테이블을 추가해 좌석 배치를 완성해주세요.`,
    ...(store.activity || []).filter((item) => !item.includes("매장이 등록되었습니다")),
  ].slice(0, 5);
  if (state.userLocation && store.lat && store.lng) {
    store.distanceKm = calculateDistanceKm(state.userLocation.lat, state.userLocation.lng, store.lat, store.lng);
  }

  state.stores = state.stores.filter(
    (item) => item !== existing && item !== googleMatch && item.id !== store.id,
  );
  state.stores.unshift(store);
  selectedStoreId = store.id;
  selectedSeatId = null;
  seatEditMode = true;
  searchInput.value = "";
  categoryFilter.value = "all";

  const message = savedToServer
    ? `${name} 등록 완료! 이제 실제 테이블을 추가해 좌석 배치를 완성해주세요.`
    : localReason === "login"
      ? `${name} 매장을 이 기기에 저장했어요. 다른 사람에게도 보이려면 로그인 후 같은 이름·주소로 다시 등록해주세요.`
      : `${name} 매장을 이 기기에 저장했어요. 서버 저장은 실패해서 아직 다른 사람에게는 보이지 않아요.`;
  searchStatus.textContent = message;
  saveState();
  storeRegistrationDialog?.close();
  storeRegistrationForm?.reset();
  pendingStoreLocation = null;
  render();
  focusNearbyMapOnStore(store);
  showToast(message);
  window.setTimeout(() => {
    document.querySelector(".seat-editor-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    document.querySelector("#addSeatButton")?.focus({ preventScroll: true });
  }, 80);
}


// ── 등급 · 스트릭 · 정확도 · 랭킹 로직 ──
function createGamificationState() {
  return {
    reportCount: 0,
    reportDates: [], // "YYYY-MM-DD" (로컬 날짜) — 스트릭 계산용
    accuracyConfirmed: 0,
    accuracyTotal: 0,
    pendingReports: [], // 15분 뒤 상태 비교 대기 중인 제보
    pointHistory: [], // { amount, reason, created_at }
    reportPointsByDate: {}, // 날짜별 제보 포인트 합계 (하루 한도용)
    lastReportAtByKey: {}, // 중복 제보 방지용
  };
}

function normalizeGamification(value) {
  const base = createGamificationState();
  if (!value || typeof value !== "object") return base;
  base.reportCount = Number.isFinite(value.reportCount) ? Math.max(0, Math.floor(value.reportCount)) : 0;
  base.reportDates = Array.isArray(value.reportDates)
    ? [...new Set(value.reportDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(-120)
    : [];
  base.accuracyConfirmed = Number.isFinite(value.accuracyConfirmed) ? Math.max(0, Math.floor(value.accuracyConfirmed)) : 0;
  base.accuracyTotal = Number.isFinite(value.accuracyTotal)
    ? Math.max(base.accuracyConfirmed, Math.floor(value.accuracyTotal))
    : base.accuracyConfirmed;
  base.pendingReports = Array.isArray(value.pendingReports)
    ? value.pendingReports.filter((r) => r && r.storeId && r.seatId && Number.isFinite(r.checkAt)).slice(-50)
    : [];
  base.pointHistory = Array.isArray(value.pointHistory)
    ? value.pointHistory.filter((e) => e && Number.isFinite(e.amount)).slice(0, 30)
    : [];
  base.reportPointsByDate =
    value.reportPointsByDate && typeof value.reportPointsByDate === "object" ? value.reportPointsByDate : {};
  base.lastReportAtByKey =
    value.lastReportAtByKey && typeof value.lastReportAtByKey === "object" ? value.lastReportAtByKey : {};
  return base;
}

function ensureGamification() {
  if (!state.gamification || typeof state.gamification !== "object") {
    state.gamification = createGamificationState();
  }
  return state.gamification;
}

function getGradeInfo(points = state.points, reportCount = ensureGamification().reportCount) {
  let index = 0;
  GRADES.forEach((grade, i) => {
    if (points >= grade.minPoints && reportCount >= grade.minReports) index = i;
  });
  const current = GRADES[index];
  const next = GRADES[index + 1] || null;
  let progress = 100;
  if (next) {
    const pointRatio = Math.min(1, Math.max(0, (points - current.minPoints) / (next.minPoints - current.minPoints)));
    const reportRatio = Math.min(1, Math.max(0, (reportCount - current.minReports) / (next.minReports - current.minReports)));
    progress = Math.round(((pointRatio + reportRatio) / 2) * 100);
  }
  return {
    ...current,
    index,
    next,
    progress,
    remainingPoints: next ? Math.max(0, next.minPoints - points) : 0,
    remainingReports: next ? Math.max(0, next.minReports - reportCount) : 0,
  };
}

function formatGradeProgress(info) {
  if (!info.next) return "최고 등급이에요";
  const parts = [];
  if (info.remainingPoints > 0) parts.push(`${info.remainingPoints}P`);
  if (info.remainingReports > 0) parts.push(`제보 ${info.remainingReports}회`);
  return `${info.next.name}까지 ${parts.join(" · ")} 남음`;
}

function toDateKey(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftDateKey(key, days) {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d + days);
  return toDateKey(date.getTime());
}

function getStreakInfo(dates = ensureGamification().reportDates, now = Date.now()) {
  const set = new Set(dates);
  const today = toDateKey(now);
  const reportedToday = set.has(today);
  // 오늘 아직 제보 전이어도 어제까지 이어졌으면 스트릭은 살아 있는 것으로 본다.
  let cursor = reportedToday ? today : set.has(shiftDateKey(today, -1)) ? shiftDateKey(today, -1) : null;
  let current = 0;
  while (cursor && set.has(cursor)) {
    current += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  let best = 0;
  [...set].sort().forEach((key) => {
    let length = 1;
    let prev = shiftDateKey(key, -1);
    while (set.has(prev)) {
      length += 1;
      prev = shiftDateKey(prev, -1);
    }
    best = Math.max(best, length);
  });
  return { current, best, reportedToday };
}

function getTrustInfo() {
  const g = ensureGamification();
  // 표본이 적을 때 점수가 널뛰지 않게 70%에서 시작하는 단순 보정 모델.
  const score = Math.round(((g.accuracyConfirmed + 7) / (g.accuracyTotal + 10)) * 100);
  return {
    score,
    confirmed: g.accuracyConfirmed,
    total: g.accuracyTotal,
    pending: g.pendingReports.length,
    measured: g.accuracyTotal > 0,
  };
}

// 좌석 업데이트/제보를 기록하고 포인트·등급·스트릭 피드백을 준다.
// points: 하루 한도가 적용되는 제보 포인트 / bonusPoints: 기존 규칙(일찍 비우기 등)으로 이미 확정된 포인트
function recordReport({ type, label, store, seat, status, points = 0, bonusPoints = 0, countReport = true, trackAccuracy = true, notify = true }) {
  const g = ensureGamification();
  const now = Date.now();
  const before = getGradeInfo();

  if (countReport && store && seat) {
    const key = `${store.id}:${seat.id}:${type}`;
    if (now - (g.lastReportAtByKey[key] || 0) < REPORT_DEDUPE_MS) {
      if (notify) showToast("같은 좌석 제보는 30분 뒤에 다시 반영돼요");
      return { counted: false, awarded: 0 };
    }
    g.lastReportAtByKey[key] = now;
  }

  if (countReport) {
    g.reportCount += 1;
    const today = toDateKey(now);
    if (!g.reportDates.includes(today)) g.reportDates.push(today);
  }

  let awarded = 0;
  if (points > 0) {
    const today = toDateKey(now);
    const earnedToday = g.reportPointsByDate[today] || 0;
    awarded = Math.min(points, Math.max(0, REPORT_POINT_DAILY_CAP - earnedToday));
    g.reportPointsByDate[today] = earnedToday + awarded;
  }
  const totalAwarded = awarded + bonusPoints;
  if (totalAwarded > 0) {
    state.points += totalAwarded;
    g.pointHistory.unshift({ amount: totalAwarded, reason: label, created_at: now });
    g.pointHistory = g.pointHistory.slice(0, 30);
  }

  if (trackAccuracy && store && seat && status) {
    // 같은 좌석의 이전 대기 제보는 새 제보로 대체한다 (스스로 정정한 경우 벌점 없음).
    g.pendingReports = g.pendingReports.filter((r) => !(r.storeId === store.id && r.seatId === seat.id));
    g.pendingReports.push({
      storeId: store.id,
      seatId: seat.id,
      status,
      reportedAt: now,
      checkAt: now + ACCURACY_CHECK_MS,
      seatStartedAt: seat.startedAt || null,
      seatExpectedEndAt: seat.expectedEndAt || null,
    });
    g.pendingReports = g.pendingReports.slice(-50);
  }

  const after = getGradeInfo();
  if (notify) {
    const streak = getStreakInfo(g.reportDates, now);
    const parts = [label];
    if (totalAwarded > 0) parts.push(`+${totalAwarded}P`);
    else if (points > 0) parts.push("오늘 제보 포인트 한도 도달");
    if (countReport) parts.push(`연속 제보 ${streak.current}일`);
    parts.push(after.index > before.index ? `등급 상승! ${after.name}` : formatGradeProgress(after));
    showToast(parts.join(" · "));
  }
  renderAdBanner();
  return { counted: countReport, awarded: totalAwarded, gradeUp: after.index > before.index };
}

// 제보 15분 뒤 좌석 상태와 비교해 신뢰 점수에 반영한다.
// 자연스러운 자리 이동(예정 시간 종료, 빈자리에 새 손님)은 일치로 본다.
function resolvePendingReports({ notify = false } = {}) {
  const g = ensureGamification();
  const now = Date.now();
  const due = g.pendingReports.filter((r) => r.checkAt <= now);
  if (!due.length) return false;
  g.pendingReports = g.pendingReports.filter((r) => r.checkAt > now);
  let changed = false;
  due.forEach((report) => {
    const store = state.stores.find((item) => item.id === report.storeId);
    const seat = store?.seats.find((item) => item.id === report.seatId);
    if (!seat) return;
    let confirmed = seat.status === report.status;
    if (!confirmed && report.status === "occupied" && seat.status === "available") {
      confirmed = Boolean(report.seatExpectedEndAt && report.seatExpectedEndAt <= now);
    }
    if (!confirmed && report.status === "available" && seat.status === "occupied") {
      confirmed = Boolean(seat.startedAt && seat.startedAt > report.reportedAt + 5 * 60 * 1000);
    }
    g.accuracyTotal += 1;
    if (confirmed) g.accuracyConfirmed += 1;
    changed = true;
  });
  if (changed) {
    saveState();
    if (notify) {
      const trust = getTrustInfo();
      showToast(`제보 정확도가 반영됐어요 · 신뢰 점수 ${trust.score}% (일치 ${trust.confirmed}/${trust.total})`);
    }
  }
  return changed;
}

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 4200);
}

// 실제 이용자 랭킹 데이터가 아직 없어 순위를 만들지 않는다.
// (profiles 테이블은 본인 행만 읽을 수 있어 전체 랭킹 조회가 불가능하다.
//  랭킹용 공개 뷰/정책이 생기면 여기서 실제 데이터를 불러오면 된다.)
function getRankingEntries() {
  return [];
}

// ── 광고 표시/숨김 로직 ──
function normalizeAdHideGradeIndex(value) {
  return Number.isInteger(value) && value >= 0 && value <= AD_NEVER_HIDE_GRADE_INDEX
    ? value
    : DEFAULT_AD_HIDE_GRADE_INDEX;
}

function loadAdSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(AD_SETTINGS_KEY) || "null");
    return { hideFromGradeIndex: normalizeAdHideGradeIndex(parsed?.hideFromGradeIndex) };
  } catch {
    return { hideFromGradeIndex: DEFAULT_AD_HIDE_GRADE_INDEX };
  }
}

function saveAdSettings() {
  try {
    localStorage.setItem(AD_SETTINGS_KEY, JSON.stringify(adSettings));
  } catch (error) {
    console.warn("광고 설정 저장 실패", error);
  }
}

function shouldShowAds(grade = getGradeInfo()) {
  return grade.index < adSettings.hideFromGradeIndex;
}

function syncAdSettingsControl() {
  if (adHideGradeSelect) adHideGradeSelect.value = String(adSettings.hideFromGradeIndex);
  if (!adSettingsStatus) return;
  const grade = getGradeInfo();
  const threshold = adSettings.hideFromGradeIndex;
  const basis =
    threshold >= AD_NEVER_HIDE_GRADE_INDEX
      ? "숨기지 않음"
      : `${GRADES[threshold].name} 이상 숨김`;
  adSettingsStatus.textContent =
    `현재 등급 ${grade.name} · 지금은 광고가 ${shouldShowAds(grade) ? "표시돼요" : "숨겨져요"} (기준: ${basis})`;
}

function renderAdBanner() {
  syncAdSettingsControl();
  if (!adBanner) return;
  const show = shouldShowAds();
  // 등급 기준 이상이면 영역 자체를 숨긴다. 미게재(unfilled)여도 빈 공간을 남기지 않는다.
  adBanner.hidden = !show || adUnfilled;
  if (show && !adUnfilled) initializeAdSenseBanner();
}

function initializeAdSenseBanner() {
  if (adInitialized || !bottomAdSlot) return;
  adInitialized = true;

  if (ADSENSE_AD_SLOT) bottomAdSlot.dataset.adSlot = ADSENSE_AD_SLOT;

  // 심사 전이거나 광고가 채워지지 않으면(unfilled) 영역을 접고,
  // 나중에 채워지면(filled) 다시 보여준다.
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      const status = bottomAdSlot.dataset.adStatus;
      if (status === "unfilled") {
        adUnfilled = true;
        if (adBanner) adBanner.hidden = true;
      } else if (status === "filled") {
        adUnfilled = false;
        renderAdBanner();
      }
    }).observe(bottomAdSlot, { attributes: true, attributeFilter: ["data-ad-status"] });
  }

  if (!document.querySelector('script[data-jaritnyang-adsense="true"]')) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT_ID}`;
    script.crossOrigin = "anonymous";
    script.dataset.jaritnyangAdsense = "true";
    script.addEventListener("error", () => {
      adUnfilled = true;
      if (adBanner) adBanner.hidden = true;
    });
    document.head.appendChild(script);
  }

  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch (error) {
    console.warn("애드센스 초기화 실패", error);
    adUnfilled = true;
    if (adBanner) adBanner.hidden = true;
    return;
  }

  // 일정 시간 안에 광고가 안 채워지면(심사 전 등) 빈 영역을 접는다.
  window.setTimeout(() => {
    if (bottomAdSlot.dataset.adStatus === "filled") return;
    if (!bottomAdSlot.querySelector("iframe")) {
      adUnfilled = true;
      if (adBanner) adBanner.hidden = true;
    }
  }, 6000);
}

function renderGamificationHeader() {
  const info = getGradeInfo();
  const streak = getStreakInfo();
  if (gradeBadge) {
    gradeBadge.textContent = info.name;
    gradeBadge.dataset.grade = String(info.index);
    gradeBadge.title = formatGradeProgress(info);
  }
  if (streakBadge) {
    streakBadge.textContent =
      streak.current > 0 ? `연속 제보 ${streak.current}일` : "오늘 첫 제보를 해보세요";
  }
}

function renderRanking() {
  if (!rankingList) return;
  const g = ensureGamification();
  if (rankingTitle) rankingTitle.textContent = "우리 동네 냥 랭킹";
  if (rankingMyRank) rankingMyRank.textContent = `내 기록 ${state.points}P · 제보 ${g.reportCount}회`;
  rankingList.innerHTML = `
    <div class="empty-state oscar-empty ranking-empty">
      <img src="./assets/oscar-face.jpg" alt="" width="72" height="72" />
      <p><strong>아직 랭킹 데이터가 없어요.</strong>
      <span>실제 이용자들의 제보가 쌓이면 순위가 여기에 표시돼요. 지금은 내 포인트와 제보 기록만 확인할 수 있어요.</span></p>
    </div>`;
}

function render() {
  expireSeats();
  resolvePendingReports();
  state.stores.forEach(ensureStoreShape);
  pointBalance.textContent = `${state.points}P`;
  renderGamificationHeader();
  renderAdBanner();
  renderRanking();
  renderUserPanel();
  renderStoreList();
  renderStoreDetail();
}

function tickLiveTimers() {
  const accuracyChanged = resolvePendingReports({ notify: true });
  const expired = expireSeats();
  if (expired || accuracyChanged) {
    render();
    return;
  }

  updateSeatTimerPins();
  updateLeaveButtonTimer();
}

function updateSeatTimerPins() {
  const store = getSelectedStore();
  if (!store) return;

  store.seats.forEach((seat) => {
    const pin = document.querySelector(
      `.seat-pin[data-store-id="${escapeSelectorValue(store.id)}"][data-seat-id="${escapeSelectorValue(seat.id)}"]`,
    );
    if (!pin) return;

    const timerInfo = getSeatTimerInfo(seat);
    const time = pin.querySelector(".seat-pin-time");
    if (time) time.textContent = timerInfo.label;
    pin.title = `${seat.label} · ${timerInfo.title}`;
    pin.classList.toggle("soon", timerInfo.isSoon);
  });
}

function updateLeaveButtonTimer() {
  const button = document.querySelector("#leaveSeatButton");
  if (!button) return;

  const cooldown = getPointCooldown();
  button.disabled = false;
  button.textContent =
    cooldown.remainingMs > 0
      ? `자리 비우기 (${formatRemainingTime(cooldown.remainingMs)})`
      : "자리 비우기";
}

function renderUserPanel() {
  accountButton.hidden = false;
  if (!state.currentUser) {
    userStatus.textContent = "비회원";
    authButton.textContent = "로그인";
    return;
  }
  userStatus.textContent = `${state.currentUser.name} · ${getGradeInfo().name} · ${getAuthMethodLabel(state.currentUser.method)}`;
  authButton.textContent = "로그아웃";
}

function renderStoreList() {
  const queryTokens = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const category = categoryFilter.value;
  const stores = state.stores.filter((store) => {
    const searchableText =
      `${store.name} ${store.address} ${store.roadAddress} ${store.note} ${getCategoryLabel(store.category)}`.toLowerCase();
    const matchesQuery = queryTokens.every((token) => searchableText.includes(token));
    const matchesCategory = category === "all" || store.category === category;
    return matchesQuery && matchesCategory;
  });

  if (!stores.length) {
    const hasAnyStore = state.stores.length > 0;
    storeList.innerHTML = `<div class="empty-state oscar-empty"><img src="./assets/oscar.jpg" alt="" width="120" height="120" /><p><strong>${hasAnyStore ? "조건에 맞는 매장이 없어요." : "아직 등록된 매장이 없어요."}</strong><span>${hasAnyStore ? "검색어나 카테고리를 바꿔보세요." : "매장주라면 첫 매장을 등록하고 실제 좌석 배치를 만들어보세요."}</span></p></div>`;
    return;
  }

  if (!stores.some((store) => store.id === selectedStoreId)) {
    selectedStoreId = stores[0].id;
  }

  storeList.innerHTML = "";
  stores.forEach((store) => {
    const stats = getStoreStats(store);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `store-button ${store.id === selectedStoreId ? "active" : ""}`;
    const hasSeatData = store.seats.length > 0;
    button.innerHTML = `
      <div class="store-name-row">
        <strong>${escapeHtml(store.name)}</strong>
        <span class="badge ${hasSeatData ? stats.badgeType : "unknown"}">${hasSeatData ? stats.label : "좌석 정보 없음"}</span>
      </div>
      <p class="store-address">${escapeHtml(store.address)}${store.localOnly ? " · 이 기기에만 저장됨" : ""}</p>
      ${hasSeatData ? `<div class="avail-bar" aria-hidden="true"><i style="width:${Math.round((stats.available / store.totalSeats) * 100)}%"></i></div>` : ""}
      <div class="meta-row">
        <span class="store-note">${hasSeatData ? `잔여 ${stats.available}석 / 전체 ${store.totalSeats}석` : "아직 좌석 현황이 등록되지 않았어요"}</span>
        <span class="store-note">${getStoreDistanceText(store)}</span>
      </div>
    `;
    button.addEventListener("click", () => {
      selectedStoreId = store.id;
      focusNearbyMapOnStore(store);
      saveState();
      render();
    });
    storeList.append(button);
  });
}

function renderStoreDetail() {
  const store = getSelectedStore();
  if (!store) {
    storeDetail.innerHTML = `
      <div class="detail-inner">
        <div class="empty-state oscar-empty detail-empty">
          <img src="./assets/oscar.jpg" alt="" width="140" height="140" />
          <p><strong>아직 보여줄 매장이 없어요.</strong>
          <span>현재 위치 주변 매장은 위 지도에서 바로 확인할 수 있어요. 매장주라면 매장을 등록하고 좌석 배치를 시작해보세요.</span></p>
          
        </div>
      </div>`;
    return;
  }
  const stats = getStoreStats(store);
  const hasSeatData = store.seats.length > 0;
  const cooldown = getPointCooldown();
  const leaveButtonLabel =
    cooldown.remainingMs > 0
      ? `자리 비우기 (${formatRemainingTime(cooldown.remainingMs)})`
      : "자리 비우기";
  storeDetail.innerHTML = `
    <div class="detail-inner">
      <div class="detail-header">
        <div class="detail-title">
          <p class="eyebrow">${getCategoryLabel(store.category)}</p>
          <h2>${escapeHtml(store.name)}</h2>
          <p class="store-address">${escapeHtml(store.address)}</p>
          <p class="store-note">${escapeHtml(store.note)}</p>
        </div>
        <span class="badge ${hasSeatData ? stats.badgeType : "unknown"}">${hasSeatData ? stats.label : "좌석 정보 없음"}</span>
      </div>

      <div class="map-hero">
      <div class="map-panel">
        <div>
          <p class="eyebrow">Google Maps 기준 위치</p>
          <strong>${escapeHtml(store.roadAddress || store.address)}</strong>
          <span>${store.lat && store.lng ? `${store.lat.toFixed(5)}, ${store.lng.toFixed(5)}` : "좌표 준비 중"}</span>
        </div>
        <a class="map-link" href="${escapeHtml(store.googleMapsUrl)}" target="_blank" rel="noopener">구글맵 열기</a>
      </div>

      <div class="google-map-shell">
        <iframe
          title="${escapeHtml(store.name)} Google Maps"
          src="${escapeHtml(store.googleMapsEmbedUrl)}"
          loading="lazy"
          referrerpolicy="no-referrer-when-downgrade"
          allowfullscreen
        ></iframe>
        <div class="map-overlay">
          ${hasSeatData
            ? `<span class="map-chip good">빈자리 ${stats.available}석</span>
               <span class="map-chip soon">곧 빔 ${stats.soon}석</span>
               <span class="map-chip">전체 ${store.totalSeats}석</span>`
            : '<span class="map-chip">좌석 현황 아직 등록 안 됨</span>'}
        </div>
      </div>
      </div>

      ${store.adCampaign?.active ? `
      <div class="business-panel">
        <div class="business-card">
          <span>광고 상태</span>
          <strong>운영 중</strong>
        </div>
        <div class="business-card">
          <span>검증 방문</span>
          <strong>${store.adCampaign.verifiedVisits || 0}건</strong>
        </div>
        <div class="business-card">
          <span>광고비</span>
          <strong>${formatCurrency(store.adCampaign.spend || 0)}</strong>
        </div>
      </div>` : ""}

      <div class="stats-grid">
        <div class="stat">
          <span>지금 남은 자리</span>
          <strong>${hasSeatData ? stats.available : "-"}</strong>
        </div>
        <div class="stat">
          <span>곧 비는 자리</span>
          <strong>${hasSeatData ? stats.soon : "-"}</strong>
        </div>
        <div class="stat">
          <span>등록된 좌석</span>
          <strong>${hasSeatData ? `${store.totalSeats}석` : "없음"}</strong>
        </div>
      </div>
      ${store.localOnly ? '<p class="policy-note">이 매장은 아직 서버에 저장되지 않아 이 기기에서만 보여요. 로그인 후 매장 등록에서 같은 이름·주소로 다시 등록하면 서버 저장을 다시 시도해요.</p>' : ""}
      ${hasSeatData ? "" : '<p class="policy-note">이 매장은 아직 좌석 현황이 등록되지 않았어요. 매장주라면 아래 매장주 수정에서 실제 테이블을 추가할 수 있어요.</p>'}

      <div class="action-row">
        ${
          state.activeSeat?.storeId === store.id
            ? `<button id="leaveSeatButton" class="danger-button" type="button">${leaveButtonLabel}</button>`
            : ""
        }
        ${
          state.activeSeat?.storeId === store.id
            ? `<button id="verifyVisitButton" class="primary-button" type="button">${getActiveSeat(store)?.verifiedAt ? "방문 인증 완료" : "방문 인증"}</button>`
            : ""
        }
      </div>
      ${
        state.activeSeat?.storeId === store.id
          ? `<p class="policy-note">${cooldown.remainingMs > 0 ? "포인트 적립은 1시간에 한 번만 가능합니다. 지금 비우면 좌석만 비워지고 포인트는 적립되지 않아요." : "예상보다 일찍 비우면 포인트가 적립됩니다. 단, 포인트 적립은 1시간에 한 번만 가능합니다."}</p>`
          : ""
      }

      <h3>자리 발자국</h3>
      <div class="seat-editor-panel">
        <div class="seat-legend" aria-label="좌석 상태 범례">
          <span><i class="dot available"></i>빈자리</span>
          <span><i class="dot soon"></i>곧 빔 (15분 내)</span>
          <span><i class="dot occupied"></i>사용중</span>
          <span><i class="dot mine"></i>내 자리</span>
        </div>
        <div class="seat-editor-toolbar">
          <label class="upload-button" for="floorPlanInput">사진으로 좌석도</label>
          <input id="floorPlanInput" type="file" accept="image/*" capture="environment" hidden />
          <button id="toggleEditModeButton" class="ghost-button" type="button">
            ${seatEditMode ? "편집 종료" : "매장주 수정"}
          </button>
          ${seatEditMode ? `
          <select id="seatTypeSelect" aria-label="추가할 좌석 유형">
            ${Object.entries(SEAT_TYPES).map(([k,v])=>`<option value="${k}">${v.label} (${v.capacity}인)</option>`).join("")}
          </select>
          <button id="addSeatButton" class="primary-button" type="button">테이블 추가</button>
          <button id="applySeatTypeButton" class="ghost-button" type="button">선택 좌석 유형 변경</button>
          <button id="toggleSelectedSeatButton" class="ghost-button" type="button">선택 좌석 상태 토글</button>
          <button id="removeSeatButton" class="ghost-button" type="button">선택 좌석 삭제</button>` : ""}
        </div>
        <div
          id="seatMap"
          class="seat-map ${store.floorPlanImage ? "has-photo" : ""} ${seatEditMode ? "editing" : ""}"
          style="${store.floorPlanImage && /^data:image\//.test(store.floorPlanImage) ? `background-image: url('${store.floorPlanImage}')` : ""}"
        >
          ${store.floorPlanImage ? "" : '<div class="floor-zones" aria-hidden="true"><span class="zone window">창가</span><span class="zone counter">카운터 · 바석</span><span class="zone door">입구</span><span class="zone hall">테이블석</span></div>'}
        </div>
        <p class="seat-map-help">
          ${seatEditMode
            ? "수정 모드: 실제 테이블만 추가해주세요. 테이블을 끌어서 배치하고, 눌러서 선택한 뒤 유형·상태를 바꾸세요. 빈 공간을 누르면 선택한 유형의 테이블이 추가됩니다."
            : hasSeatData
              ? "빈 테이블을 누르면 오스카가 그 자리를 맡아줘요. 예상 이용 시간을 알려주세요."
              : "아직 등록된 테이블이 없어요. 매장주 수정에서 실제 좌석을 등록하면 현황이 표시돼요."}
        </p>
      </div>

      <h3>최근 냥보</h3>
      ${store.activity.length
        ? `<ul class="activity-list">${store.activity.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
        : '<p class="empty-state">아직 등록된 이용 정보가 없어요.</p>'}
    </div>
  `;

  const seatMap = document.querySelector("#seatMap");
  store.seats.forEach((seat) => {
    const card = document.createElement("button");
    const isMine = seat.userToken === "me";
    const timerInfo = getSeatTimerInfo(seat);
    card.type = "button";
    card.className = `seat-pin table-${seatTypeOf(seat)} ${seat.status === "available" ? "available" : "occupied"}`;
    card.dataset.storeId = store.id;
    card.dataset.seatId = seat.id;
    if (timerInfo.isSoon) card.classList.add("soon");
    if (isMine) card.classList.add("mine");
    if (seatEditMode) card.classList.add("editing");
    if (seat.id === selectedSeatId) card.classList.add("selected");
    card.style.left = `${seat.x}%`;
    card.style.top = `${seat.y}%`;
    const label = document.createElement("span");
    label.className = "seat-pin-label";
    label.textContent = seat.label;
    const time = document.createElement("span");
    time.className = "seat-pin-time";
    time.textContent = timerInfo.label;
    const chairs = document.createElement("span");
    chairs.className = "seat-chairs";
    chairs.setAttribute("aria-hidden", "true");
    chairs.textContent = "●".repeat(Math.min(6, seat.capacity || 2));
    card.append(chairs, label, time);
    card.title = `${seat.label} · ${timerInfo.title}`;
    card.setAttribute(
      "aria-label",
      `${seat.label}, ${seat.status === "available" ? "빈 좌석, 눌러서 이용 등록" : `이용 중, ${timerInfo.title}`}${isMine ? ", 내 좌석" : ""}`,
    );
    card.addEventListener("pointerdown", (event) => {
      if (!seatEditMode) return;
      const rect = seatMap.getBoundingClientRect();
      const move = (ev) => {
        seat.x = Math.max(5, Math.min(95, Math.round(((ev.clientX - rect.left) / rect.width) * 100)));
        seat.y = Math.max(8, Math.min(92, Math.round(((ev.clientY - rect.top) / rect.height) * 100)));
        card.style.left = `${seat.x}%`; card.style.top = `${seat.y}%`;
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); saveState(); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    card.addEventListener("click", (event) => {
      event.stopPropagation();
      if (seatEditMode) {
        selectedSeatId = seat.id;
        render();
        return;
      }
      if (seat.status === "available" || seat.userToken === "me") {
        openCheckInDialog(seat);
      }
    });
    seatMap.append(card);
  });

  seatMap.addEventListener("click", (event) => {
    if (!seatEditMode || event.target !== seatMap) return;
    const rect = seatMap.getBoundingClientRect();
    addSeatAt(store, ((event.clientX - rect.left) / rect.width) * 100, ((event.clientY - rect.top) / rect.height) * 100, document.querySelector("#seatTypeSelect")?.value || "two");
    saveState();
    render();
  });

  document.querySelector("#floorPlanInput").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 4 * 1024 * 1024) {
      searchStatus.textContent = "좌석도 사진은 4MB 이하 이미지만 올릴 수 있어요.";
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      store.floorPlanImage = reader.result;
      store.activity = [
        `${formatClock(Date.now())} 좌석도 사진이 업데이트되었습니다.`,
        ...store.activity.filter((item) => !item.includes("아직 등록된")),
      ].slice(0, 5);
      saveState();
      render();
    });
    reader.readAsDataURL(file);
  });

  document.querySelector("#toggleEditModeButton").addEventListener("click", () => {
    seatEditMode = !seatEditMode;
    render();
  });

  document.querySelector("#addSeatButton")?.addEventListener("click", () => {
    addSeatAt(store, 50, 55, document.querySelector("#seatTypeSelect")?.value || "two");
    saveState();
    render();
  });
  document.querySelector("#applySeatTypeButton")?.addEventListener("click", () => {
    const seat = store.seats.find((item) => item.id === selectedSeatId);
    if (!seat) { searchStatus.textContent = "먼저 테이블을 눌러 선택해주세요."; return; }
    const type = document.querySelector("#seatTypeSelect")?.value || "two";
    seat.type = type; seat.capacity = SEAT_TYPES[type].capacity;
    seat.label = `${SEAT_TYPES[type].label} ${store.seats.indexOf(seat) + 1}`;
    saveState(); render();
  });
  document.querySelector("#toggleSelectedSeatButton")?.addEventListener("click", () => {
    const seat = store.seats.find((item) => item.id === selectedSeatId);
    if (!seat) { searchStatus.textContent = "먼저 테이블을 눌러 선택해주세요."; return; }
    toggleSeatStatus(store, seat);
    saveState(); render();
  });

  document.querySelector("#removeSeatButton")?.addEventListener("click", () => {
    if (!store.seats.length) return;
    const lastSeat = store.seats.find((item) => item.id === selectedSeatId) || store.seats[store.seats.length - 1];
    if (lastSeat.userToken === "me") {
      searchStatus.textContent = "내가 이용 중인 좌석은 삭제할 수 없어요. 먼저 자리를 비워주세요.";
      return;
    }
    store.seats = store.seats.filter((item) => item.id !== lastSeat.id);
    if (selectedSeatId === lastSeat.id) selectedSeatId = null;
    store.totalSeats = store.seats.length;
    store.activity = [
      `${formatClock(Date.now())} 매장주가 좌석 수를 ${store.totalSeats}석으로 수정했습니다.`,
      ...store.activity.filter((item) => !item.includes("아직 등록된")),
    ].slice(0, 5);
    saveState();
    render();
  });

  document.querySelector("#leaveSeatButton")?.addEventListener("click", () => {
    // 쿨다운은 포인트 적립만 막는다. 자리 비우기 자체는 언제든 가능해야 한다.
    releaseCurrentSeat(true);
    saveState();
    render();
  });

  document.querySelector("#verifyVisitButton")?.addEventListener("click", () => {
    if (!state.currentUser) {
      authDialog.showModal();
      return;
    }
    if (getActiveSeat(store)?.verifiedAt) {
      searchStatus.textContent = "이미 방문 인증이 완료되었습니다.";
      return;
    }
    visitCodeInput.value = "";
    visitDialog.showModal();
  });

}

function openCheckInDialog(seat) {
  if (!state.currentUser) {
    // 비로그인이면 가입 화면부터 띄우지 않고, 좌석 정보를 먼저 보여준 뒤 로그인 선택지를 준다.
    pendingSeatId = seat.id;
    const store = getSelectedStore();
    const type = SEAT_TYPES[seatTypeOf(seat)];
    const timerInfo = getSeatTimerInfo(seat);
    searchStatus.textContent = `${seat.label} 정보를 확인했어요. 자리 맡기와 포인트 적립은 로그인 후 사용할 수 있어요.`;
    if (seatGuestDialog && seatGuestTitle && seatGuestInfo) {
      seatGuestTitle.textContent = `${seat.label} 자리 정보`;
      seatGuestInfo.innerHTML = `
        <div class="account-metric"><span>매장</span><strong>${escapeHtml(store?.name || "")}</strong></div>
        <div class="account-metric"><span>좌석</span><strong>${escapeHtml(type.label)} · ${seat.capacity || type.capacity}인</strong></div>
        <div class="account-metric"><span>상태</span><strong>${escapeHtml(timerInfo.title)}</strong></div>
        <p class="search-status">둘러보기는 로그인 없이 가능해요. 이 자리를 맡아두고 포인트까지 받으려면 로그인해주세요.</p>`;
      try { seatGuestDialog.showModal(); } catch { seatGuestDialog.setAttribute("open", ""); }
    } else {
      authDialog.showModal();
    }
    return;
  }
  pendingSeatId = seat.id;
  durationInput.value = 60;
  durationOutput.value = "60분";
  memoInput.value = "";
  dialogTitle.textContent = `${seat.label} 자리 맡기`;
  checkInDialog.showModal();
}

function releaseCurrentSeat(earnPoints) {
  const active = state.activeSeat;
  if (!active) return;

  const store = state.stores.find((item) => item.id === active.storeId);
  const seat = store?.seats.find((item) => item.id === active.seatId);
  if (!seat) return;

  const now = Date.now();
  const leftEarly = now < seat.expectedEndAt;
  const minutesEarly = Math.max(0, Math.round((seat.expectedEndAt - now) / 60000));
  const cooldown = getPointCooldown(now);
  const isVerified = Boolean(seat.verifiedAt);
  const canEarnPoints = earnPoints && leftEarly && isVerified && cooldown.remainingMs === 0;
  const earned = canEarnPoints ? Math.min(50, Math.max(5, minutesEarly)) : 0;
  const remoteSessionId = seat.remoteSessionId || active.remoteSessionId;

  if (earned > 0) state.lastPointEarnedAt = now;
  store.activity = [
    earned > 0
      ? `${formatClock(now)} ${seat.label}을 예상보다 ${minutesEarly}분 일찍 비워 ${earned}P가 적립되었습니다.`
      : earnPoints && leftEarly && !isVerified
        ? `${formatClock(now)} ${seat.label}을 비웠지만 방문 인증이 없어 포인트는 적립되지 않았습니다.`
      : earnPoints && leftEarly && cooldown.remainingMs > 0
        ? `${formatClock(now)} ${seat.label}을 비웠지만 1시간 제한으로 포인트는 적립되지 않았습니다.`
      : `${formatClock(now)} ${seat.label} 이용이 종료되었습니다.`,
    ...store.activity.filter((item) => !item.includes("아직 등록된")),
  ].slice(0, 5);

  seat.status = "available";
  seat.startedAt = null;
  seat.expectedEndAt = null;
  seat.userToken = null;
  seat.memo = "";
  seat.verifiedAt = null;
  seat.remoteSessionId = null;
  state.activeSeat = null;
  void syncEndSeatSession(remoteSessionId);
  // 직접 비운 경우에만 제보로 센다. 다른 자리로 옮기며 자동 해제된 경우는 상태만 갱신한다.
  recordReport({
    type: "release",
    label: earned > 0 ? "일찍 비우기 제보" : "자리 비움 제보",
    store,
    seat,
    status: "available",
    points: earnPoints ? 5 : 0,
    bonusPoints: earned,
    countReport: earnPoints,
    notify: earnPoints,
  });
}

function verifyCurrentVisit() {
  const active = state.activeSeat;
  if (!active || !state.currentUser) return;

  const store = state.stores.find((item) => item.id === active.storeId);
  const seat = store?.seats.find((item) => item.id === active.seatId);
  if (!store || !seat) return;
  if (seat.verifiedAt) {
    searchStatus.textContent = "이미 방문 인증이 완료되었습니다.";
    return;
  }

  const code = visitCodeInput.value.trim();
  if (!code) {
    searchStatus.textContent = "매장에서 발급한 방문 인증 코드를 입력해주세요.";
    return;
  }
  // 매장 코드 검증 서버가 연동되기 전에는 인증된 것으로 처리하지 않는다.
  if (store.source === "google-places" || !window.JaritnyangDB?.isConfigured() || !state.currentUser?.supabase) {
    searchStatus.textContent = "이 매장은 아직 방문 인증 코드가 연동되지 않았어요. 인증 없이도 자리 비우기는 가능해요.";
    return;
  }

  const now = Date.now();
  seat.verifiedAt = now;
  state.activeSeat.verifiedAt = now;
  recordVerifiedVisit(store, now);
  const gamification = ensureGamification();
  gamification.pendingReports = gamification.pendingReports.filter(
    (r) => !(r.storeId === store.id && r.seatId === seat.id),
  );
  gamification.accuracyConfirmed += 1;
  gamification.accuracyTotal += 1;
  recordReport({
    type: "verify-visit",
    label: "방문 인증 제보",
    store,
    seat,
    status: "occupied",
    points: 10,
    trackAccuracy: false,
  });
  void syncVerifiedVisit(store, seat);
  store.activity = [
    `${formatClock(now)} ${state.currentUser.name}님의 실제 방문이 인증되었습니다.`,
    ...store.activity.filter((item) => !item.includes("아직 등록된")),
  ].slice(0, 5);
  searchStatus.textContent = "방문 인증이 완료되었습니다.";
  saveState();
  render();
}

function recordVerifiedVisit(store, now) {
  ensureAdCampaign(store);
  if (!store.adCampaign?.active) return;

  store.adCampaign.verifiedVisits += 1;
  store.adCampaign.spend += store.adCampaign.feePerVerifiedVisit;
  state.billingEvents.unshift({
    id: `bill-${now}`,
    storeId: store.id,
    userId: state.currentUser.id,
    amount: store.adCampaign.feePerVerifiedVisit,
    reason: "verified_visit",
    createdAt: now,
  });
  state.billingEvents = state.billingEvents.slice(0, 20);
}

function expireSeats() {
  const now = Date.now();
  let changed = false;
  state.stores.forEach((store) => {
    store.seats.forEach((seat) => {
      if (seat.status === "occupied" && Number.isFinite(seat.expectedEndAt) && seat.expectedEndAt <= now) {
        if (seat.userToken === "me") state.activeSeat = null;
        seat.status = "available";
        seat.startedAt = null;
        seat.expectedEndAt = null;
        seat.userToken = null;
        seat.memo = "";
        seat.verifiedAt = null;
        seat.remoteSessionId = null;
        changed = true;
      }
    });
  });
  if (changed) saveState();
  return changed;
}

function ensureStoreShape(store) {
  store.seats = Array.isArray(store.seats) ? store.seats : [];
  store.activity = Array.isArray(store.activity) ? store.activity : [];
  store.totalSeats = store.seats.length;
  store.roadAddress ||= store.address;
  store.floorPlanImage ||= null;
  store.googleMapsUrl ||= createGoogleMapsSearchUrl(store.name, store.address, store.lat, store.lng);
  store.googleMapsEmbedUrl ||= createGoogleMapsEmbedUrl(store.name, store.address, store.lat, store.lng);
  ensureAdCampaign(store);
  store.seats.forEach((seat, index) => {
    seat.type = seatTypeOf(seat);
    seat.capacity = SEAT_TYPES[seat.type].capacity;
    if (!Number.isFinite(seat.x) || !Number.isFinite(seat.y)) {
      const columns = Math.ceil(Math.sqrt(store.seats.length));
      const rows = Math.ceil(store.seats.length / columns);
      const position = getSeatPosition(index, columns, rows);
      seat.x = position.x;
      seat.y = position.y;
    }
  });
}

function ensureAdCampaign(store) {
  // 실제 캠페인 데이터가 없으면 없는 것으로 둔다 (광고비·예산을 지어내지 않음).
  if (!store.adCampaign?.active) store.adCampaign = null;
}

function getActiveSeat(store) {
  if (!state.activeSeat || state.activeSeat.storeId !== store.id) return null;
  return store.seats.find((seat) => seat.id === state.activeSeat.seatId) || null;
}

function getSelectedStore() {
  return state.stores.find((store) => store.id === selectedStoreId) || state.stores[0] || null;
}

function getStoreStats(store) {
  const available = store.seats.filter((seat) => seat.status === "available").length;
  const soon = store.seats.filter((seat) => {
    if (seat.status !== "occupied") return false;
    return seat.expectedEndAt - Date.now() <= 15 * 60 * 1000;
  }).length;
  let badgeType = "good";
  let label = "여유";
  if (available <= 2 && soon > 0) {
    badgeType = "soon";
    label = "곧 비냥";
  } else if (available <= 2) {
    badgeType = "full";
    label = "빽빽냥";
  }
  return {
    available,
    soon,
    badgeType,
    label,
    soonText: soon > 0 ? `${soon}석 15분 내 예상` : "여유 있음",
  };
}

function getPointCooldown(now = Date.now()) {
  if (!state.lastPointEarnedAt) return { remainingMs: 0 };
  const elapsed = now - state.lastPointEarnedAt;
  return {
    remainingMs: Math.max(0, POINT_COOLDOWN_MS - elapsed),
  };
}

function formatRemainingTime(ms) {
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}분`;
  if (minutes === 0) return `${hours}시간`;
  return `${hours}시간 ${minutes}분`;
}

function getSeatTimerInfo(seat) {
  if (seat.status === "available") {
    return {
      label: "비었냥",
      title: "바로 이용 가능",
      isSoon: false,
    };
  }

  const remainingMs = Math.max(0, seat.expectedEndAt - Date.now());
  const isSoon = remainingMs <= 15 * 60 * 1000;
  const countdown = formatSeatCountdown(remainingMs);
  return {
    label: countdown,
    title: `${countdown} 후 비울 예정${seat.memo ? ` · ${seat.memo}` : ""}`,
    isSoon,
  };
}

function formatSeatCountdown(ms) {
  if (ms <= 0) return "곧 비움";
  if (ms < 60 * 1000) return `${Math.ceil(ms / 1000)}초`;
  return formatRemainingTime(ms);
}

function addSeatAt(store, x, y, type = "two") {
  const index = store.seats.length + 1;
  store.seats.push({
    id: `seat-${Date.now()}-${index}`,
    label: `${SEAT_TYPES[type]?.label || "2인석"} ${index}`,
    type: SEAT_TYPES[type] ? type : "two",
    capacity: SEAT_TYPES[type]?.capacity || 2,
    x: Math.max(5, Math.min(95, Math.round(x))),
    y: Math.max(8, Math.min(92, Math.round(y))),
    status: "available",
    startedAt: null,
    expectedEndAt: null,
    userToken: null,
    memo: "",
    verifiedAt: null,
  });
  store.totalSeats = store.seats.length;
  store.activity = [
    `${formatClock(Date.now())} 매장주가 ${SEAT_TYPES[type]?.label || "좌석"}을 추가했습니다.`,
    ...store.activity.filter((item) => !item.includes("아직 등록된")),
  ].slice(0, 5);
}

function toggleSeatStatus(store, seat) {
  const now = Date.now();
  if (seat.status === "available") {
    seat.status = "occupied";
    seat.startedAt = now;
    seat.expectedEndAt = now + 45 * 60 * 1000;
    seat.userToken = "owner";
    seat.memo = "매장주 수정";
  } else {
    if (seat.userToken === "me") state.activeSeat = null;
    seat.status = "available";
    seat.startedAt = null;
    seat.expectedEndAt = null;
    seat.userToken = null;
    seat.memo = "";
    seat.verifiedAt = null;
    seat.remoteSessionId = null;
  }
  store.activity = [
    `${formatClock(now)} 매장주가 ${seat.label} 상태를 수정했습니다.`,
    ...store.activity.filter((item) => !item.includes("아직 등록된")),
  ].slice(0, 5);
  recordReport({
    type: "owner-toggle",
    label: seat.status === "occupied" ? "좌석 사용중 업데이트" : "좌석 빈자리 업데이트",
    store,
    seat,
    status: seat.status,
    points: 3,
  });
}

function sortStoresByDistance(location) {
  state.stores.forEach((store) => {
    store.distanceKm =
      store.lat && store.lng ? calculateDistanceKm(location.lat, location.lng, store.lat, store.lng) : null;
  });
  state.stores.sort((a, b) => {
    const aRank = a.source === "google-places" ? 1 : 0;
    const bRank = b.source === "google-places" ? 1 : 0;
    return aRank - bRank || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  });
}

function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  const radius = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

function getStoreDistanceText(store) {
  const source = getSourceLabel(store.source);
  if (!Number.isFinite(store.distanceKm)) return source;
  return `${store.distanceKm.toFixed(1)}km · ${source}`;
}

function getAuthMethodLabel(method) {
  return {
    email: "이메일",
    phone: "전화번호",
    kakao: "카카오톡",
    google: "구글",
  }[method] || "기타";
}

function formatCurrency(value) {
  return new Intl.NumberFormat("ko-KR", {
    style: "currency",
    currency: "KRW",
    maximumFractionDigits: 0,
  }).format(value);
}

function inferCategory(text) {
  if (text.includes("스터디")) return "study";
  if (text.includes("카페") || text.includes("커피")) return "cafe";
  return "food";
}

function stripHtml(value) {
  return String(value || "").replace(/<[^>]+>/g, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cloneData(value) {
  return typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

function hashText(value) {
  return Array.from(value).reduce((hash, char) => {
    return (hash * 31 + char.charCodeAt(0)) >>> 0;
  }, 7);
}

function getSourceLabel(source) {
  return source === "google-places" ? "구글 지도" : "자릿냥 등록";
}

function createGoogleMapsSearchUrl(name, address, lat, lng, placeId = null) {
  const query = lat && lng ? `${lat},${lng}` : `${name} ${address}`;
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", query);
  if (placeId) url.searchParams.set("query_place_id", placeId);
  return url.toString();
}

function createGoogleMapsEmbedUrl(name, address, lat, lng) {
  const query = lat && lng ? `${lat},${lng}` : `${name} ${address}`;
  return `https://www.google.com/maps?q=${encodeURIComponent(query)}&z=16&output=embed`;
}

function getGoogleTypeLabel(types = []) {
  const typeLabels = {
    cafe: "Google Places 카페",
    restaurant: "Google Places 음식점",
    food: "Google Places 음식점",
    bakery: "Google Places 베이커리",
    bar: "Google Places 바",
    university: "Google Places 학습 공간",
    library: "Google Places 학습 공간",
  };
  return types.map((type) => typeLabels[type]).find(Boolean) || "";
}

function getSeatSubText(seat) {
  if (seat.status === "available") return "톡 눌러 이용 시간을 알려주세요.";
  const minutes = Math.max(0, Math.ceil((seat.expectedEndAt - Date.now()) / 60000));
  const memo = seat.memo ? `${seat.memo} · ` : "";
  return `${memo}${minutes}분 후 비울 예정`;
}

function getCategoryLabel(category) {
  return {
    cafe: "카페",
    study: "스터디 공간",
    food: "음식점",
  }[category];
}

function formatClock(time) {
  return new Intl.DateTimeFormat("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(time);
}

function formatDateTime(time) {
  if (!time) return "시간 정보 없음";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(time));
}

function escapeSelectorValue(value) {
  if (window.CSS?.escape) return window.CSS.escape(String(value));
  return String(value).replace(/["\\]/g, "\\$&");
}

function getSessionStatusLabel(status) {
  return {
    active: "이용 중",
    ended: "이용 완료",
    expired: "시간 만료",
    reported: "신고됨",
  }[status] || status || "기록";
}
