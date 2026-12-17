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
const STORAGE_KEY = "jaritnyang.mvp.v5";
const GOOGLE_PLACES_SEARCH_ENDPOINT = "/api/google-places-search";
const GOOGLE_PLACES_NEARBY_ENDPOINT = "/api/google-places-nearby";
const POINT_COOLDOWN_MS = 60 * 60 * 1000;
const VERIFIED_VISIT_AD_FEE = 300;
const TIMER_REFRESH_MS = 1000;
// ── 등급 · 스트릭 · 랭킹 ──
// 등급은 포인트와 제보 횟수를 모두 채워야 오른다 (포인트만 모아서는 못 오름).
const GRADES = [
  { name: "새끼냥", minPoints: 0, minReports: 0 },
  { name: "자리냥", minPoints: 50, minReports: 3 },
  { name: "골목대장냥", minPoints: 200, minReports: 15 },
  { name: "자릿냥 마스터", minPoints: 500, minReports: 40 },
];
const REPORT_POINT_DAILY_CAP = 30; // 제보 포인트 하루 한도 (어뷰징 방지)
const REPORT_DEDUPE_MS = 30 * 60 * 1000; // 같은 좌석 같은 제보는 30분 내 중복 반영 안 함
const ACCURACY_CHECK_MS = 15 * 60 * 1000; // 제보 15분 뒤 상태와 비교해 신뢰 점수 반영
// 동네 랭킹 데모 데이터 (실제 이용자 데이터 아님 — 화면에도 데모로 표시)
const DEMO_RANKING = [
  { name: "창가자리냥", points: 620, reports: 48, streak: 12 },
  { name: "콘센트헌터", points: 480, reports: 36, streak: 9 },
  { name: "오스카친구", points: 355, reports: 27, streak: 7 },
  { name: "조용한작업냥", points: 260, reports: 19, streak: 5 },
  { name: "점심자리요정", points: 180, reports: 14, streak: 4 },
  { name: "스터디냥이", points: 120, reports: 9, streak: 3 },
  { name: "카페순례냥", points: 75, reports: 5, streak: 2 },
  { name: "첫제보냥", points: 40, reports: 2, streak: 1 },
];

const seedStores = [
  createStore("gangnam-cafe-luna", "카페 루나 강남", "cafe", "서울 강남구 테헤란로 22길", 12, "콘센트 좌석과 2인석이 많은 카페", 37.501, 127.039),
  createStore("gangnam-bistro-neul", "비스트로 늘 강남", "food", "서울 강남구 강남대로 96길", 14, "혼밥석과 창가 테이블이 빠르게 도는 식당", 37.499, 127.028),
  createStore("yeoksam-focus-den", "포커스덴 역삼", "study", "서울 강남구 논현로 85길", 20, "조용한 집중석과 작은 회의 테이블 운영", 37.502, 127.036),
  createStore("hongdae-study-flow", "스터디플로우 홍대", "study", "서울 마포구 와우산로 29길", 18, "팀플석과 1인 집중석이 함께 있는 공간", 37.556, 126.923),
  createStore("hongdae-noodle-moon", "누들문 홍대", "food", "서울 마포구 어울마당로 48", 11, "점심과 저녁 회전율이 빠른 캐주얼 식당", 37.552, 126.921),
  createStore("hapjeong-cafe-bori", "카페 보리 합정", "cafe", "서울 마포구 독막로 6길", 16, "작업하기 좋은 긴 테이블과 창가석 보유", 37.548, 126.914),
  createStore("seongsu-table-house", "테이블하우스 성수", "food", "서울 성동구 연무장길 8", 10, "점심 시간 회전율이 빠른 작은 식당", 37.544, 127.055),
  createStore("seongsu-cotton-cafe", "코튼카페 성수", "cafe", "서울 성동구 서울숲4길 21", 15, "디저트 좌석과 작업석이 섞인 카페", 37.546, 127.043),
  createStore("jamsil-river-cafe", "리버냥 카페 잠실", "cafe", "서울 송파구 올림픽로 35길", 22, "넓은 테이블과 단체석이 많은 카페", 37.515, 127.103),
  createStore("jamsil-bowl-day", "보울데이 잠실", "food", "서울 송파구 백제고분로 7길", 13, "빠르게 먹고 이동하기 좋은 덮밥 매장", 37.511, 127.083),
  createStore("itaewon-taco-yard", "타코야드 이태원", "food", "서울 용산구 이태원로 20길", 12, "2인석 중심의 캐주얼 다이닝", 37.534, 126.994),
  createStore("sinchon-study-nest", "스터디네스트 신촌", "study", "서울 서대문구 연세로 11길", 24, "시험 기간 좌석 변동이 많은 스터디 공간", 37.559, 126.936),
];

const state = loadState();
let selectedStoreId = state.selectedStoreId || state.stores[0].id;
let pendingSeatId = null;
let seatEditMode = false;
let selectedSeatId = null;
function seatTypeOf(seat) { return SEAT_TYPES[seat?.type] ? seat.type : "two"; }
let isDatabaseConnected = false;
let seatSessionChannel = null;

const storeList = document.querySelector("#storeList");
const storeDetail = document.querySelector("#storeDetail");
const pointBalance = document.querySelector("#pointBalance");
const gradeBadge = document.querySelector("#gradeBadge");
const streakBadge = document.querySelector("#streakBadge");
const rankingTitle = document.querySelector("#rankingTitle");
const rankingList = document.querySelector("#rankingList");
const rankingMyRank = document.querySelector("#rankingMyRank");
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

try { render(); } catch(e){ console.error(e); }
try { initializeDatabase(); } catch(e){ console.error(e); }
setInterval(tickLiveTimers, TIMER_REFRESH_MS);

searchInput.addEventListener("input", render);
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    searchGooglePlaces();
  }
});
categoryFilter.addEventListener("change", render);
googleSearchButton.addEventListener("click", searchGooglePlaces);
nearbyButton.addEventListener("click", findNearbyStores);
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

saveAccountButton.addEventListener("click", () => {
  void saveAccountProfile();
});

accountLogoutButton.addEventListener("click", async () => {
  accountDialog.close();
  await signOutCurrentUser();
});
resetDemoButton.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  const fresh = getInitialState();
  state.stores = fresh.stores;
  state.points = fresh.points;
  state.gamification = fresh.gamification;
  state.lastPointEarnedAt = fresh.lastPointEarnedAt;
  state.currentUser = fresh.currentUser;
  state.billingEvents = fresh.billingEvents;
  state.activeSeat = fresh.activeSeat;
  selectedStoreId = state.stores[0].id;
  saveState();
  render();
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = displayNameInput.value.trim() || "자릿냥이";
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
  if (window.JaritnyangDB?.isConfigured()) {
    try {
      await window.JaritnyangDB.signInWithOtp({ email, phone });
      searchStatus.textContent = email
        ? "Supabase 로그인 메일을 보냈어요. 메일 링크를 누른 뒤 다시 자릿냥으로 돌아오세요."
        : "Supabase 휴대폰 OTP를 보냈어요. OTP 입력 화면은 다음 단계에서 붙이면 됩니다.";
      authDialog.close();
      return;
    } catch (error) {
      console.warn(error);
      searchStatus.textContent = "Supabase 로그인이 실패해서 일단 데모 로그인으로 진행할게요.";
    }
  }

  signInDemoUser(email ? "email" : "phone", name, contact);
  authDialog.close();
});

document.querySelectorAll(".provider-button").forEach((button) => {
  button.addEventListener("click", async () => {
    const provider = button.dataset.provider;
    const label = provider === "kakao" ? "카카오톡" : "구글";
    if (window.JaritnyangDB?.isConfigured()) {
      try {
        await window.JaritnyangDB.signInWithOAuth(provider);
        return;
      } catch (error) {
        console.warn(error);
        searchStatus.textContent = "간편 로그인이 실패해서 일단 데모 로그인으로 진행할게요.";
      }
    }
    signInDemoUser(provider, `${label} 사용자`, `${provider}@demo.local`);
    authDialog.close();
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
  const seat = store.seats.find((item) => item.id === pendingSeatId);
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

function createSeats(count) {
  // 실제 매장처럼 창가석(상단) · 바석(우측 카운터) · 2/4인 테이블(중앙) 순으로 배치
  const pattern = ["window", "two", "four", "two", "bar", "four", "two", "window", "group", "solo"];
  return Array.from({ length: count }, (_, index) => {
    const type = pattern[index % pattern.length];
    const pos = getTablePosition(index, count, type);
    return {
      id: `seat-${index + 1}`,
      label: `${SEAT_TYPES[type].label} ${index + 1}`,
      type,
      capacity: SEAT_TYPES[type].capacity,
      x: pos.x, y: pos.y,
      status: "available", startedAt: null, expectedEndAt: null,
      userToken: null, memo: "", verifiedAt: null,
    };
  });
}

function getTablePosition(index, count, type) {
  if (type === "window") return { x: 14 + (index % 4) * 18, y: 13 };
  if (type === "bar" || type === "solo") return { x: 90, y: 30 + (index % 4) * 16 };
  const cols = count > 14 ? 4 : 3;
  const slot = index;
  return { x: 16 + (slot % cols) * (56 / Math.max(1, cols - 1)), y: 38 + Math.floor(slot / cols) * 17 };
}

function createStore(id, name, category, address, totalSeats, note, lat = null, lng = null) {
  return {
    id,
    externalId: null,
    source: "jaritnyang-demo",
    adCampaign: {
      active: id.includes("cafe") || id.includes("bistro"),
      feePerVerifiedVisit: VERIFIED_VISIT_AD_FEE,
      verifiedVisits: 0,
      spend: 0,
      budget: 50000,
    },
    name,
    category,
    address,
    roadAddress: address,
    lat,
    lng,
    googleMapsUrl: createGoogleMapsSearchUrl(name, address, lat, lng),
    googleMapsEmbedUrl: createGoogleMapsEmbedUrl(name, address, lat, lng),
    totalSeats,
    note,
    seats: createSeats(totalSeats),
    floorPlanImage: null,
    activity: ["아직 등록된 이용 정보가 없습니다."],
  };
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
  const now = Date.now();
  const stores = cloneData(seedStores);
  seedOccupancy(stores, now);
  return {
    points: 0,
    gamification: createGamificationState(),
    lastPointEarnedAt: null,
    currentUser: null,
    billingEvents: [],
    activeSeat: null,
    selectedStoreId: stores[0].id,
    stores,
  };
}

function seedOccupancy(stores, now) {
  stores.forEach((store, storeIndex) => {
    const occupiedCount = Math.min(store.seats.length - 1, 2 + (storeIndex % 5));
    for (let index = 0; index < occupiedCount; index += 1) {
      const seatIndex = (index * 3 + storeIndex) % store.seats.length;
      const duration = [10, 18, 25, 35, 45, 60][(storeIndex + index) % 6];
      store.seats[seatIndex] = {
        ...store.seats[seatIndex],
        status: "occupied",
        startedAt: now - (15 + index * 11) * 60 * 1000,
        expectedEndAt: now + duration * 60 * 1000,
        userToken: `visitor-${storeIndex}-${index}`,
        memo: ["노트북 작업", "식사 중", "조용히 이용", "곧 이동", "대화 중"][
          (storeIndex + index) % 5
        ],
      };
    }
    store.activity = [
      `${formatClock(now - 4 * 60 * 1000)} 방문자 업데이트 ${occupiedCount}건이 반영되었습니다.`,
      `${formatClock(now - 9 * 60 * 1000)} 주변 자리 현황을 새로 확인했습니다.`,
    ];
  });
}

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return getInitialState();

  try {
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed.stores) || !parsed.stores.length) return getInitialState();
    parsed.currentUser ||= null;
    parsed.billingEvents = Array.isArray(parsed.billingEvents) ? parsed.billingEvents : [];
    parsed.lastPointEarnedAt = Number.isFinite(parsed.lastPointEarnedAt) ? parsed.lastPointEarnedAt : null;
    parsed.points = Number.isFinite(parsed.points) ? Math.max(0, parsed.points) : 0;
    parsed.gamification = normalizeGamification(parsed.gamification);
    parsed.activeSeat ||= null;
    parsed.stores = parsed.stores.filter((store) => store && Array.isArray(store.seats) && store.seats.length);
    if (!parsed.stores.length) return getInitialState();
    parsed.stores.forEach(ensureStoreShape);
    if (
      parsed.activeSeat &&
      !parsed.stores.some(
        (store) =>
          store.id === parsed.activeSeat.storeId &&
          store.seats.some((seat) => seat.id === parsed.activeSeat.seatId && seat.userToken === "me"),
      )
    ) {
      parsed.activeSeat = null;
    }
    return parsed;
  } catch {
    return getInitialState();
  }
}

function saveState() {
  state.selectedStoreId = selectedStoreId;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    // 좌석도 사진(data URL)이 용량을 초과하면 사진만 빼고 다시 저장한다.
    console.warn("상태 저장 실패, 좌석도 사진 없이 재시도합니다.", error);
    try {
      const slim = cloneData(state);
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
  if (!db?.isConfigured()) {
    searchStatus.textContent = "Demo mode. Add Supabase values in config.js to use a real DB.";
    return;
  }

  try {
    searchStatus.textContent = "Connecting to Supabase DB...";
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
    searchStatus.textContent = "Supabase DB connected. Seat updates can now sync in real time.";

    seatSessionChannel = db.subscribeToSeatSessions(() => {
      void refreshStoresFromDatabase({ silent: true });
    });
  } catch (error) {
    console.warn(error);
    isDatabaseConnected = false;
    searchStatus.textContent = "Supabase DB connection failed. The app is staying in demo mode.";
  }
}

async function refreshStoresFromDatabase(options = {}) {
  const db = window.JaritnyangDB;
  if (!db?.isConfigured()) return;

  const stores = await db.loadStores();
  if (!stores.length) {
    if (!options.silent) {
      searchStatus.textContent = "Supabase is connected, but no stores exist yet. Run supabase-seed.sql first.";
    }
    return;
  }

  state.stores = stores;
  const selectedExists = state.stores.some((store) => store.id === selectedStoreId);
  selectedStoreId = selectedExists ? selectedStoreId : state.stores[0].id;
  const mySeat = findMyActiveSeat();
  state.activeSeat = mySeat
    ? {
        storeId: mySeat.store.id,
        seatId: mySeat.seat.id,
        expectedEndAt: mySeat.seat.expectedEndAt,
        remoteSessionId: mySeat.seat.remoteSessionId,
      }
    : null;
  saveState();
  render();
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
  renderAccountDialog(getDemoAccountData());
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
  const myRank = getRankingEntries().find((entry) => entry.isMe)?.rank;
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
      <span>동네 순위 (데모)</span>
      <strong>${myRank}위</strong>
      <small>가상 닉네임 기준 데모 랭킹</small>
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

function getDemoAccountData() {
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
    searchStatus.textContent = "데모 계정 닉네임이 저장되었습니다.";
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

function signInDemoUser(method, name, contact) {
  state.currentUser = {
    id: `user-${hashText(`${method}-${contact}`)}`,
    method,
    name,
    contact,
    signedInAt: Date.now(),
  };
  searchStatus.textContent =
    `${name}님으로 로그인했습니다. 실제 서비스에서는 Supabase Auth와 ${getAuthMethodLabel(method)} 인증을 연결합니다.`;
  saveState();
  render();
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
  const tail = context === "nearby"
    ? "대신 데모 매장을 현재 위치와 가까운 순서로 보여드려요."
    : "대신 현재 데모 매장 목록을 그대로 보여드려요.";
  if (code === "GOOGLE_MAPS_API_KEY_MISSING") {
    return `실제 가게 검색은 아직 연결 전이에요. 서버(Vercel 환경변수)에 GOOGLE_MAPS_API_KEY를 설정하면 켜집니다. ${tail}`;
  }
  if (code === "EMPTY_NEARBY") {
    return `반경 1.2km 안에서 찾은 가게가 없어요. ${tail}`;
  }
  if (code === "PLACES_API_NOT_FOUND") {
    return `가게 검색 서버(/api)를 찾지 못했어요. 배포에 api 함수가 포함됐는지 확인해주세요. ${tail}`;
  }
  return `가게 검색에 연결하지 못했어요. 잠시 후 다시 시도해주세요. ${tail}`;
}

async function searchGooglePlaces() {
  const query = buildGoogleQuery();
  if (!query) {
    searchStatus.textContent = "검색어를 입력하면 Google Places 기준으로 매장을 찾을 수 있어요.";
    return;
  }

  googleSearchButton.disabled = true;
  searchStatus.textContent = `"${query}" 기준으로 Google Places를 확인하는 중입니다.`;

  try {
    const items = await fetchPlacesItems(
      `${GOOGLE_PLACES_SEARCH_ENDPOINT}?query=${encodeURIComponent(query)}&display=5`,
    );
    const stores = items.map(normalizeGoogleStore);
    if (!stores.length) {
      searchStatus.textContent = "구글 검색 결과가 없어서 현재 데모 매장을 유지합니다.";
      return;
    }

    mergeStores(stores);
    selectedStoreId = stores[0].id;
    saveState();
    searchStatus.textContent =
      `Google Places 결과 ${stores.length}곳을 불러오고, 좌석 현황은 자릿냥 데이터로 연결했습니다.`;
    render();
  } catch (error) {
    searchStatus.textContent = getPlacesFallbackMessage(error, "search");
  } finally {
    googleSearchButton.disabled = false;
  }
}

async function findNearbyStores() {
  if (!navigator.geolocation) {
    searchStatus.textContent = "이 브라우저에서는 위치 확인을 사용할 수 없어요.";
    return;
  }

  nearbyButton.disabled = true;
  searchStatus.textContent = "현재 위치를 확인하는 중입니다.";

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const location = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      state.userLocation = location;
      searchStatus.textContent = "내 위치 주변 매장을 Google Places 기준으로 확인하는 중입니다.";

      try {
        const category = categoryFilter.value;
        const items = await fetchPlacesItems(
          `${GOOGLE_PLACES_NEARBY_ENDPOINT}?lat=${location.lat}&lng=${location.lng}&category=${category}&display=8`,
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
        selectedStoreId = stores[0].id;
        searchStatus.textContent =
          `내 위치 주변 Google Places 결과 ${stores.length}곳을 불러왔습니다.`;
      } catch (error) {
        sortStoresByDistance(location);
        selectedStoreId = state.stores[0].id;
        searchStatus.textContent = getPlacesFallbackMessage(error, "nearby");
      } finally {
        saveState();
        render();
        nearbyButton.disabled = false;
      }
    },
    (geoError) => {
      searchStatus.textContent =
        geoError?.code === 1
          ? "위치 권한이 꺼져 있어요. 사파리 주소창의 '가' 버튼 → 웹사이트 설정에서 위치를 허용한 뒤 다시 눌러주세요."
          : geoError?.code === 3
            ? "위치를 확인하는 데 시간이 오래 걸려요. 잠시 후 다시 시도해주세요."
            : "현재 위치를 확인하지 못했어요. 데모 매장 목록에서 동네를 검색해보세요.";
      nearbyButton.disabled = false;
    },
    {
      enableHighAccuracy: true,
      maximumAge: 60000,
      timeout: 10000,
    },
  );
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
  const totalSeats = 8 + (seed % 18);
  const store = createStore(
    `google-${seed}`,
    name,
    category,
    address,
    totalSeats,
    getGoogleTypeLabel(item.types) || "Google Places로 찾은 매장",
    lat,
    lng,
  );
  store.externalId = item.id || `${lat}-${lng}`;
  store.source = "google-places";
  store.roadAddress = address;
  store.googleMapsUrl = createGoogleMapsSearchUrl(name, address, lat, lng, item.id);
  store.googleMapsEmbedUrl = createGoogleMapsEmbedUrl(name, address, lat, lng);
  store.activity = ["Google Places 결과에 자릿냥 좌석 데이터를 연결했습니다."];
  ensureStoreShape(store);
  return store;
}

function mergeStores(stores) {
  stores.forEach((store) => {
    const existingIndex = state.stores.findIndex(
      (item) => item.externalId && item.externalId === store.externalId,
    );
    if (existingIndex >= 0) {
      state.stores[existingIndex] = {
        ...state.stores[existingIndex],
        ...store,
        seats: state.stores[existingIndex].seats,
        activity: state.stores[existingIndex].activity,
      };
    } else {
      state.stores.unshift(store);
    }
  });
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

function getRankingEntries() {
  const g = ensureGamification();
  const me = {
    name: state.currentUser?.name || "나",
    points: state.points,
    reports: g.reportCount,
    streak: getStreakInfo(g.reportDates).current,
    isMe: true,
  };
  const entries = [...DEMO_RANKING.map((entry) => ({ ...entry, isMe: false })), me].sort(
    (a, b) => b.points - a.points || b.reports - a.reports || a.name.localeCompare(b.name, "ko"),
  );
  let rank = 0;
  entries.forEach((entry, i) => {
    if (i === 0 || entry.points !== entries[i - 1].points || entry.reports !== entries[i - 1].reports) {
      rank = i + 1;
    }
    entry.rank = rank;
  });
  return entries;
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
  const store = getSelectedStore();
  const district = store?.address?.match(/([가-힣]+구|[가-힣]+동)/)?.[1] || "우리 동네";
  if (rankingTitle) rankingTitle.textContent = `${district} 냥 랭킹`;
  const entries = getRankingEntries();
  const me = entries.find((entry) => entry.isMe);
  if (rankingMyRank) rankingMyRank.textContent = `내 순위 ${me.rank}위 · ${me.points}P`;
  rankingList.innerHTML = entries
    .map((entry) => {
      const grade = getGradeInfo(entry.points, entry.reports);
      return `
        <div class="ranking-row ${entry.isMe ? "is-me" : ""}">
          <span class="ranking-rank ${entry.rank <= 3 ? "top" : ""}">${entry.rank}</span>
          <div class="ranking-user">
            <strong>${escapeHtml(entry.name)}${entry.isMe ? " (나)" : ""}</strong>
            <span>제보 ${entry.reports}회 · 연속 ${entry.streak}일</span>
          </div>
          <span class="grade-chip" data-grade="${grade.index}">${grade.name}</span>
          <strong class="ranking-points">${entry.points}P</strong>
        </div>`;
    })
    .join("");
}

function render() {
  expireSeats();
  resolvePendingReports();
  state.stores.forEach(ensureStoreShape);
  pointBalance.textContent = `${state.points}P`;
  renderGamificationHeader();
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
    storeList.innerHTML = '<div class="empty-state oscar-empty"><img src="./assets/oscar.jpg" alt="" width="120" height="120" /><p><strong>앗, 맞는 자리가 없어요.</strong><span>다른 동네나 매장명으로 다시 찾아볼까요? 오스카가 계속 살펴보고 있을게요.</span></p></div>';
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
    button.innerHTML = `
      <div class="store-name-row">
        <strong>${escapeHtml(store.name)}</strong>
        <span class="badge ${store.adCampaign?.active ? "ad" : stats.badgeType}">${store.adCampaign?.active ? "광고" : stats.label}</span>
      </div>
      <p class="store-address">${escapeHtml(store.address)}</p>
      <div class="avail-bar" aria-hidden="true"><i style="width:${store.totalSeats ? Math.round((stats.available / store.totalSeats) * 100) : 0}%"></i></div>
      <div class="meta-row">
        <span class="store-note">잔여 ${stats.available}석 / 전체 ${store.totalSeats}석</span>
        <span class="store-note">${getStoreDistanceText(store)}</span>
      </div>
    `;
    button.addEventListener("click", () => {
      selectedStoreId = store.id;
      saveState();
      render();
    });
    storeList.append(button);
  });
}

function renderStoreDetail() {
  const store = getSelectedStore();
  const stats = getStoreStats(store);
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
        <span class="badge ${stats.badgeType}">${stats.label}</span>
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
          <span class="map-chip good">빈자리 ${stats.available}석</span>
          <span class="map-chip soon">곧 빔 ${stats.soon}석</span>
          <span class="map-chip">전체 ${store.totalSeats}석</span>
        </div>
      </div>
      </div>

      <div class="business-panel">
        <div class="business-card">
          <span>광고 상태</span>
          <strong>${store.adCampaign?.active ? "운영 중" : "미운영"}</strong>
        </div>
        <div class="business-card">
          <span>검증 방문</span>
          <strong>${store.adCampaign?.verifiedVisits || 0}건</strong>
        </div>
        <div class="business-card">
          <span>예상 광고비</span>
          <strong>${formatCurrency(store.adCampaign?.spend || 0)}</strong>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat">
          <span>지금 남은 자리</span>
          <strong>${stats.available}</strong>
        </div>
        <div class="stat">
          <span>곧 비는 자리</span>
          <strong>${stats.soon}</strong>
        </div>
        <div class="stat">
          <span>냥뢰도</span>
          <strong>${stats.reliability}%</strong>
        </div>
      </div>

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
        <button id="simulateButton" class="ghost-button" type="button">방문자 업데이트 추가</button>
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
          ${seatEditMode ? "수정 모드: 테이블을 끌어서 배치하고, 눌러서 선택한 뒤 유형·상태를 바꾸세요. 빈 공간을 누르면 선택한 유형의 테이블이 추가됩니다." : "빈 테이블을 누르면 오스카가 그 자리를 맡아줘요. 예상 이용 시간을 알려주세요."}
        </p>
      </div>

      <h3>최근 냥보</h3>
      <ul class="activity-list">
        ${store.activity.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
      </ul>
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

  document.querySelector("#removeSeatButton").addEventListener("click", () => {
    if (store.seats.length <= 1) return;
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

  document.querySelector("#simulateButton").addEventListener("click", () => {
    simulateVisitorUpdate(store);
    saveState();
    render();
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

  const code = visitCodeInput.value.trim().toUpperCase();
  if (code !== "NYANG") {
    searchStatus.textContent = "방문 인증 코드를 확인해주세요. 데모 코드는 NYANG입니다.";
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
  searchStatus.textContent = "방문 인증이 완료되었습니다. 실제 서비스에서는 QR/NFC/영수증 코드로 검증합니다.";
  saveState();
  render();
}

function recordVerifiedVisit(store, now) {
  ensureAdCampaign(store);
  if (!store.adCampaign.active) return;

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

function simulateVisitorUpdate(store) {
  const availableSeat = store.seats.find((seat) => seat.status === "available");
  if (!availableSeat) return;

  const now = Date.now();
  const duration = [30, 45, 60, 90][Math.floor(Math.random() * 4)];
  availableSeat.status = "occupied";
  availableSeat.startedAt = now;
  availableSeat.expectedEndAt = now + duration * 60 * 1000;
  availableSeat.userToken = `visitor-${Math.random().toString(16).slice(2)}`;
  availableSeat.memo = "방문자 냥보";
  store.activity = [
    `${formatClock(now)} 다른 방문자가 ${availableSeat.label} 이용 시간을 ${duration}분으로 등록했습니다.`,
    ...store.activity.filter((item) => !item.includes("아직 등록된")),
  ].slice(0, 5);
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
  store.adCampaign ||= {
    active: false,
    feePerVerifiedVisit: VERIFIED_VISIT_AD_FEE,
    verifiedVisits: 0,
    spend: 0,
    budget: 50000,
  };
}

function getActiveSeat(store) {
  if (!state.activeSeat || state.activeSeat.storeId !== store.id) return null;
  return store.seats.find((seat) => seat.id === state.activeSeat.seatId) || null;
}

function getSelectedStore() {
  return state.stores.find((store) => store.id === selectedStoreId) || state.stores[0];
}

function getStoreStats(store) {
  const available = store.seats.filter((seat) => seat.status === "available").length;
  const occupied = store.totalSeats - available;
  const soon = store.seats.filter((seat) => {
    if (seat.status !== "occupied") return false;
    return seat.expectedEndAt - Date.now() <= 15 * 60 * 1000;
  }).length;
  const reliability = Math.min(99, Math.max(72, Math.round(96 - occupied * 1.4 + soon * 1.8)));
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
    reliability,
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
  state.stores.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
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
  }[method] || "데모";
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
  return source === "google-places" ? "구글 기준" : "데모 기준";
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
