let runtimeMode = "ready";
let elapsedTenths = 0;
let clockTimer = null;
const stateText = document.getElementById("runtimeState");
const startButton = document.getElementById("startControl");
const pauseButton = document.getElementById("pauseControl");
const endButton = document.getElementById("endControl");
const clock = document.getElementById("runtimeClock");
const progress = document.getElementById("timeProgress");
const eventText = document.getElementById("eventText");
const runtimeProgramName = document.getElementById("runtimeProgramName");
const runtimeNextName = document.getElementById("runtimeNextName");
const runtimeNextMeta = document.getElementById("runtimeNextMeta");
const runtimeModeLabel = document.getElementById("runtimeModeLabel");
const runtimeInstructions = document.getElementById("runtimeInstructions");
const previewCurrent = document.getElementById("previewCurrent");
const previewNext = document.getElementById("previewNext");
const previewInstruction = document.getElementById("previewInstruction");
const sideScreenTitle = document.getElementById("sideScreenTitle");
const sideScreenMeta = document.getElementById("sideScreenMeta");
const mainScreenCanvas = document.getElementById("mainScreenCanvas");
const mainScreenEyebrow = document.getElementById("mainScreenEyebrow");
const mainScreenTitle = document.getElementById("mainScreenTitle");
const mainScreenStatus = document.getElementById("mainScreenStatus");
const queuePosition = document.getElementById("queuePosition");
let currentQueueItem = document.getElementById("queueProgram04");
let currentQueueStatus = document.getElementById("queueProgram04Status");
const nextQueueItem = document.getElementById("queueProgram05");
const nextQueueStatus = document.getElementById("queueProgram05Status");
const followingQueueItem = document.getElementById("queueProgram06");
const barrageState = document.getElementById("barrageState");
const toggleBarrage = document.getElementById("toggleBarrage");
const prototypeBarrage = document.getElementById("prototypeBarrage");
let barrageVisible = false;

toggleBarrage.addEventListener("click", () => {
  barrageVisible = !barrageVisible;
  barrageState.textContent = barrageVisible ? "显示中" : "隐藏";
  toggleBarrage.textContent = barrageVisible ? "隐藏弹幕" : "显示弹幕";
  prototypeBarrage.hidden = !barrageVisible;
  setEvent(barrageVisible ? "弹幕已显示" : "弹幕已隐藏并清屏");
});

document.getElementById("clearBarrage").addEventListener("click", () => {
  prototypeBarrage.hidden = true;
  setEvent("弹幕已清屏");
});

function showBlackOutput(status) {
  mainScreenCanvas.classList.add("black-output");
  mainScreenEyebrow.textContent = "MAIN OUTPUT";
  mainScreenTitle.textContent = "黑场";
  mainScreenStatus.textContent = status;
}

function showProgramOutput() {
  mainScreenCanvas.classList.remove("black-output");
  mainScreenEyebrow.textContent = "SHOW 2026";
  mainScreenTitle.textContent = runtimeProgramName.textContent.includes("互动") ? "互动抽奖" : "星河";
  mainScreenStatus.textContent = "主屏 · 正在输出";
}

function formatClock(tenths) {
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths % 10}`;
}

function setEvent(message) {
  eventText.textContent = `${new Date().toLocaleTimeString("zh-CN", { hour12: false })}　${message}`;
}

function startTimer() {
  clearInterval(clockTimer);
  clockTimer = setInterval(() => {
    elapsedTenths += 1;
    clock.textContent = formatClock(elapsedTenths);
    progress.style.width = `${Math.min((elapsedTenths / 2600) * 100, 100)}%`;
  }, 100);
}

startButton.addEventListener("click", () => {
  if (runtimeMode !== "ready") return;
  runtimeMode = "playing";
  stateText.textContent = "运行中 · 主屏输出";
  showProgramOutput();
  startButton.textContent = "运行中";
  startButton.disabled = true;
  pauseButton.disabled = false;
  endButton.disabled = false;
  currentQueueStatus.textContent = `${currentQueueItem.dataset.index || "04"} · 运行中`;
  setEvent("节目已开始");
  startTimer();
});

pauseButton.addEventListener("click", () => {
  if (runtimeMode === "playing") {
    runtimeMode = "paused";
    clearInterval(clockTimer);
    stateText.textContent = "已暂停";
    pauseButton.textContent = "继续";
    mainScreenStatus.textContent = "主屏 · 画面已暂停";
    currentQueueStatus.textContent = `${currentQueueItem.dataset.index || "04"} · 已暂停`;
    setEvent("节目已暂停");
  } else if (runtimeMode === "paused") {
    runtimeMode = "playing";
    stateText.textContent = "运行中 · 主屏输出";
    pauseButton.textContent = "暂停";
    mainScreenStatus.textContent = "主屏 · 正在输出";
    currentQueueStatus.textContent = `${currentQueueItem.dataset.index || "04"} · 运行中`;
    setEvent("节目已继续");
    startTimer();
  }
});

endButton.addEventListener("click", () => {
  runtimeMode = "ended";
  clearInterval(clockTimer);
  stateText.textContent = "已结束";
  startButton.textContent = "节目已结束";
  startButton.disabled = true;
  pauseButton.textContent = "暂停";
  pauseButton.disabled = true;
  endButton.disabled = true;
  currentQueueStatus.textContent = `${currentQueueItem.dataset.index || "04"} · 已结束`;
  showBlackOutput("主屏 · 节目已结束 · 黑场");
  setEvent("节目已手动结束");
});

document.getElementById("prepareNext").addEventListener("click", () => {
  clearInterval(clockTimer);
  runtimeMode = "ready";
  elapsedTenths = 0;
  clock.textContent = "00:00.0";
  progress.style.width = "0";
  stateText.textContent = "准备 · 主屏黑场";
  startButton.textContent = "开始并出画面";
  startButton.disabled = false;
  pauseButton.disabled = true;
  endButton.disabled = false;
  runtimeProgramName.textContent = "互动抽奖";
  runtimeNextName.textContent = "相声《新社团》";
  runtimeNextMeta.textContent = "两位演员已候场";
  runtimeModeLabel.textContent = "当前节目 · 现场控制";
  sideScreenTitle.textContent = "互动抽奖";
  sideScreenMeta.textContent = "lottery-widget · 本地沙箱 · 观众可见";
  previewCurrent.textContent = "当前：互动抽奖";
  previewNext.textContent = "下一节目：相声《新社团》";
  previewInstruction.textContent = "确认抽奖串词与奖品顺序";
  runtimeInstructions.innerHTML = "<div><b>灯光</b><span>抽奖环节保持暖色主场</span></div><div><b>音响</b><span>确认抽奖提示音已待命</span></div><div><b>后台</b><span>按名单顺序准备奖品</span></div>";
  currentQueueItem.classList.remove("current");
  currentQueueItem.classList.add("done");
  currentQueueStatus.textContent = "04 · 已结束";
  nextQueueItem.classList.add("current");
  nextQueueStatus.textContent = "05 · 已准备 · 配置警告";
  followingQueueItem.hidden = false;
  queuePosition.textContent = "05 / 08";
  nextQueueItem.dataset.index = "05";
  currentQueueItem = nextQueueItem;
  currentQueueStatus = nextQueueStatus;
  showBlackOutput("主屏 · 下一节目已预载 · 等待手动开始");
  setEvent("已准备下一节目");
});

document.getElementById("closeRuntime").addEventListener("click", () => window.close());
