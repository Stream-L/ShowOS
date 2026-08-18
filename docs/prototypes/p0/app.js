const views = [...document.querySelectorAll(".view")];
const navItems = [...document.querySelectorAll(".nav-item")];

function showView(name) {
  views.forEach((view) => view.classList.toggle("active", view.dataset.viewName === name));
  navItems.forEach((item) => item.classList.toggle("active", item.dataset.view === name));
}

document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.view));
});

const programRows = document.getElementById("programList");
const detailName = document.getElementById("detailName");
const detailMode = document.getElementById("detailMode");
const nameInput = document.getElementById("programNameInput");
const categoryInput = document.getElementById("programCategoryInput");
const modeInput = document.getElementById("programModeInput");
const durationInput = document.getElementById("programDurationInput");

function getSelectedProgram() {
  return programRows.querySelector(".program-row.selected");
}

programRows.addEventListener("click", (event) => {
  const row = event.target.closest(".program-row");
  if (!row) return;
  programRows.querySelectorAll(".program-row").forEach((item) => item.classList.remove("selected"));
  row.classList.add("selected");
  detailName.textContent = row.dataset.program;
  detailMode.textContent = row.dataset.mode;
  nameInput.value = row.dataset.program;
  categoryInput.value = row.dataset.category;
  modeInput.value = row.dataset.mode;
  durationInput.value = row.dataset.duration;
  loadTransitionSettings(row);
});

nameInput.addEventListener("input", () => {
  const row = getSelectedProgram();
  if (!row) return;
  const value = nameInput.value || "未命名节目";
  row.dataset.program = value;
  row.querySelector(".program-copy b").textContent = value;
  detailName.textContent = value;
});

durationInput.addEventListener("input", () => {
  const row = getSelectedProgram();
  if (!row) return;
  row.dataset.duration = durationInput.value;
  row.querySelector("time").textContent = durationInput.value || "--:--";
});

function updateProgramMeta() {
  const row = getSelectedProgram();
  if (!row) return;
  row.dataset.category = categoryInput.value || "未分类";
  row.dataset.mode = modeInput.value;
  row.querySelector(".program-copy small").textContent = `${modeInput.value} · ${row.dataset.category}`;
  detailMode.textContent = modeInput.value;
}

categoryInput.addEventListener("input", updateProgramMeta);
modeInput.addEventListener("change", updateProgramMeta);

const preStartDisplay = document.getElementById("preStartDisplay");
const startPolicy = document.getElementById("startPolicy");
const postEndDisplay = document.getElementById("postEndDisplay");
const transitionSummary = document.getElementById("transitionSummary");
const transitionDefaults = {
  preStartDisplay: "主屏黑场",
  startPolicy: "等待中控手动开始",
  postEndDisplay: "主屏黑场"
};

function loadTransitionSettings(row) {
  Object.entries(transitionDefaults).forEach(([key, value]) => {
    if (!row.dataset[key]) row.dataset[key] = value;
  });
  preStartDisplay.value = row.dataset.preStartDisplay;
  startPolicy.value = row.dataset.startPolicy;
  postEndDisplay.value = row.dataset.postEndDisplay;
  updateTransitionSummary();
}

function updateTransitionSummary() {
  const preparedOutput = preStartDisplay.value.replace("主屏", "");
  const startAction = startPolicy.value.startsWith("等待") ? "手动开始" : "自动播放";
  const endOutput = postEndDisplay.value.replace("主屏", "").replace("节目", "");
  transitionSummary.innerHTML = `<span>准备节目</span><i>→</i><b>${preparedOutput}</b><i>→</i><b>${startAction}</b><i>→</i><span>出画面并播放</span><i>→</i><b>结束后${endOutput}</b>`;
}

function saveTransitionSettings() {
  const row = getSelectedProgram();
  if (!row) return;
  row.dataset.preStartDisplay = preStartDisplay.value;
  row.dataset.startPolicy = startPolicy.value;
  row.dataset.postEndDisplay = postEndDisplay.value;
  updateTransitionSummary();
}

preStartDisplay.addEventListener("change", saveTransitionSettings);
startPolicy.addEventListener("change", saveTransitionSettings);
postEndDisplay.addEventListener("change", saveTransitionSettings);
loadTransitionSettings(getSelectedProgram());

document.getElementById("addProgram").addEventListener("click", () => {
  const count = programRows.children.length + 1;
  const row = document.createElement("li");
  row.className = "program-row warning";
  row.dataset.program = "未命名节目";
  row.dataset.mode = "现场控制";
  row.dataset.category = "未分类";
  row.dataset.duration = "--:--";
  row.innerHTML = `<span class="drag-handle">::</span><span class="program-index">${String(count).padStart(2, "0")}</span><span class="program-copy"><b>未命名节目</b><small>现场控制 · 未分类</small></span><time>--:--</time>`;
  programRows.appendChild(row);
  document.getElementById("programCount").textContent = count;
  row.click();
});

document.getElementById("openRuntime").addEventListener("click", () => {
  window.open("runtime.html", "showos-runtime", "popup,width=1440,height=900");
});

const showDialog = document.getElementById("showDialog");
document.getElementById("chooseShow").addEventListener("click", () => showDialog.showModal());

document.getElementById("copyProjectPath").addEventListener("click", (event) => {
  event.currentTarget.textContent = "已复制";
});

document.querySelectorAll("[data-copy-value]").forEach((button) => {
  button.addEventListener("click", () => {
    void navigator.clipboard?.writeText(button.dataset.copyValue);
    button.textContent = "已复制";
  });
});

const programEstimates = {
  "02": "02 · 开场舞《逐光》 · 当前节目",
  "03": "03 · 主持开场 · 预计 20:16",
  "04": "04 · 歌曲《星河》 · 预计 20:19",
  "05": "05 · 互动抽奖 · 预计 20:23"
};
document.querySelectorAll("[data-program-query]").forEach((select) => {
  select.addEventListener("change", () => {
    select.closest(".terminal-query").querySelector("[data-program-estimate]").textContent = programEstimates[select.value];
  });
});

document.getElementById("rescanResources").addEventListener("click", () => {
  const scanState = document.getElementById("scanState");
  scanState.textContent = "扫描完成 · 新识别 1 个文件";
  scanState.classList.add("warning-text");
});

document.getElementById("importResources").addEventListener("click", () => {
  document.getElementById("resourceFileInput").click();
});

document.getElementById("resourceFileInput").addEventListener("change", (event) => {
  const count = event.target.files.length;
  if (!count) return;
  const scanState = document.getElementById("scanState");
  scanState.textContent = `待导入 ${count} 个外部文件`;
  scanState.classList.add("warning-text");
});

const instructionDialog = document.getElementById("instructionDialog");
const instructionRole = document.getElementById("instructionRole");
const instructionSummary = document.getElementById("instructionSummary");
const instructionPreviewRole = document.getElementById("instructionPreviewRole");
const instructionPreviewText = document.getElementById("instructionPreviewText");

document.querySelectorAll("[data-instruction]").forEach((button) => {
  button.addEventListener("click", () => {
    instructionRole.value = button.dataset.role;
    instructionSummary.value = button.dataset.summary;
    instructionPreviewRole.textContent = button.dataset.role;
    instructionPreviewText.textContent = button.dataset.summary;
    instructionDialog.showModal();
  });
});

instructionRole.addEventListener("change", () => {
  instructionPreviewRole.textContent = instructionRole.value;
});

instructionSummary.addEventListener("input", () => {
  instructionPreviewText.textContent = instructionSummary.value || "未填写短提示";
});

const roleDialog = document.getElementById("roleDialog");
const roleDialogTitle = document.getElementById("roleDialogTitle");
const roleNameInput = document.getElementById("roleNameInput");
const roleDescriptionInput = document.getElementById("roleDescriptionInput");
const roleTerminalCount = document.getElementById("roleTerminalCount");
const roleInstructionSummary = document.getElementById("roleInstructionSummary");

const roleInstructions = {
  主持: [["开场舞《逐光》", "节目运行时", "节目尾声到侧台候场"], ["主持开场", "节目准备时", "确认两位主持均已就位"], ["歌曲《星河》", "上一节目运行时", "准备歌曲节目串词"]],
  演员: [["开场舞《逐光》", "上一节目运行时", "全体舞蹈演员候场"], ["歌曲《星河》", "节目准备时", "歌手确认手持麦克风"], ["谢幕与合影", "上一节目运行时", "全体演员到两侧候场"]],
  灯光: [["开场舞《逐光》", "节目运行时", "音乐起后切蓝金主场"], ["主持开场", "节目准备时", "切主持人定点光"], ["歌曲《星河》", "节目运行时", "副歌切星空效果"]],
  音响: [["开场舞《逐光》", "节目准备时", "确认视频内嵌音频已开"], ["主持开场", "节目准备时", "打开两支主持麦"], ["歌曲《星河》", "上一节目运行时", "确认伴奏与歌手返听"]],
  后台: [["开场舞《逐光》", "节目运行时", "清空下一节目上场通道"], ["互动抽奖", "上一节目运行时", "奖品推至舞台右侧"], ["谢幕与合影", "节目准备时", "确认合影台阶就位"]]
};

function renderRoleInstructions(role) {
  const header = "<div><span>节目</span><span>提示时机</span><span>指令</span></div>";
  const rows = roleInstructions[role].map(([program, trigger, content]) => `<div><b>${program}</b><span>${trigger}</span><span>${content}</span></div>`).join("");
  roleInstructionSummary.innerHTML = header + rows;
}

document.querySelectorAll("[data-role-card]").forEach((button) => {
  button.addEventListener("click", () => {
    roleDialogTitle.textContent = button.dataset.name;
    roleNameInput.value = button.dataset.name;
    roleDescriptionInput.value = button.dataset.description;
    roleTerminalCount.textContent = `${button.dataset.terminalCount} 个`;
    renderRoleInstructions(button.dataset.name);
    roleDialog.showModal();
  });
});

roleNameInput.addEventListener("input", () => {
  roleDialogTitle.textContent = roleNameInput.value || "未命名岗位";
});

const terminalCodeMode = document.getElementById("terminalCodeMode");
const fixedCodeField = document.getElementById("fixedCodeField");
terminalCodeMode?.addEventListener("change", () => {
  fixedCodeField.hidden = terminalCodeMode.value !== "fixed";
});
