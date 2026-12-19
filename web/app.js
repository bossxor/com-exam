(() => {
  const root = document.querySelector("#app");
  const storageStatus = document.querySelector("#storage-status");
  const homeButton = document.querySelector("#home");
  const viewer = document.querySelector("#figure-viewer");
  const figureStage = viewer.querySelector(".figure-stage");
  const figureContent = viewer.querySelector(".figure-content");
  const figureScale = document.querySelector("#figure-scale");
  const smaller = document.querySelector("#figure-smaller");
  const larger = document.querySelector("#figure-larger");
  let zoom = 100;
  const banks = window.BANKS = [];
  const modes = {
    exam: ["실전처럼 풀기", "60분 · 다 풀고 나서 채점과 문항별 해설", "실전 모드"],
    study: ["하나 풀고 해설", "한 문제씩 풀고 바로 정답과 해설 확인", "하나 풀고 해설"],
    guide: ["해설 보며 풀기", "문제와 함께 정답·해설을 보면서 풀이", "해설 보며 풀기"]
  };
  const modeKey = cur => cur.mode === "exam" ? "exam" : cur.guide ? "guide" : "study";
  let storage;
  let savedSnapshot;
  let storageConflict = false;
  try {
    storage = window.localStorage;
    savedSnapshot = storage.getItem(Core.RECORD_KEY);
  } catch {
    storage = undefined;
    storageStatus.hidden = false;
  }
  const existing = Core.loadRecord({ getItem: () => savedSnapshot }, null);
  const record = existing ?? Core.emptyRecord();
  if (savedSnapshot != null && !existing) {
    // Never replace unreadable bytes or records from a newer app version.
    // Keep practice usable without writing back to this store.
    storage = undefined;
    storageStatus.hidden = false;
    storageStatus.textContent = "기존 기록 형식을 읽을 수 없어 원본을 보관했습니다. 이번 풀이는 임시로만 진행하며 창을 닫으면 사라집니다.";
  }
  let damagedCurrent = record.current != null && !Core.isValidCurrent(record.current);
  let pool = [];
  let byId = new Map();
  let incompleteCatalog = false;
  let page = "";
  let timer;
  let timerMark = null;
  let prior;
  let result;

  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
  const button = (label, action, attrs = "") => '<button type="button" data-action="' + action + '" ' + attrs + ">" + label + "</button>";
  const current = () => damagedCurrent ? null : record.current;
  const question = () => byId.get(current()?.ids[current()?.idx]);
  function showStorageConflict() {
    if (storageConflict) return;
    storageConflict = true;
    clearInterval(timer);
    timerMark = null;
    storageStatus.textContent = "다른 탭에서 기록이 변경되어 이 탭에서는 저장을 멈췄습니다. 최신 기록은 '다시 열기'로 확인할 수 있습니다. ";
    const reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = "다시 열기";
    reload.addEventListener("click", () => window.location.reload());
    storageStatus.append(reload);
    storageStatus.hidden = false;
  }

  function matchesSavedSnapshot() {
    if (storageConflict) return false;
    try {
      if (storage && savedSnapshot !== undefined && storage.getItem(Core.RECORD_KEY) !== savedSnapshot) {
        showStorageConflict();
        return false;
      }
    } catch {
      // Keep the session usable in memory if storage later becomes unavailable.
      storage = undefined;
      storageStatus.hidden = false;
    }
    return true;
  }

  function save() {
    if (!matchesSavedSnapshot()) return;
    const snapshot = JSON.stringify(record);
    storageStatus.hidden = Core.saveRecord(storage, record);
    if (storageStatus.hidden) savedSnapshot = snapshot;
  }
  const sessionAvailable = () => current()?.ids.every(id => byId.has(id));
  const clock = seconds => [Math.floor(seconds / 60), seconds % 60].map(x => String(x).padStart(2, "0")).join(":");
  const bankTitle = id => banks.find(bank => bank.id === id)?.title ?? id;

  window.addBank = bank => {
    const errors = Core.validateBank(bank);
    if (banks.some(item => item.id === bank?.id)) errors.push("duplicate bank id");
    if (errors.length) console.warn("문제집 등록 실패", bank?.id, errors);
    else banks.push(bank);
  };

  function render(name, html) {
    const changed = page !== name;
    page = name;
    homeButton.hidden = name === "home";
    root.innerHTML = html;
    if (changed) {
      root.scrollTo(0, 0);
      root.querySelector("h1")?.focus({ preventScroll: true });
    }
  }

  function home() {
    clearInterval(timer);
    timerMark = null;
    const cur = current();
    const groups = new Map();
    const sourceLabels = { kcci: "기출", "kcci-old": "구 기출", ref: "참고 문제", ai: "AI 문제" };
    for (const bank of banks) {
      const match = /^ref-youngjin-(\d{4})-(\d{2})$/.exec(bank.id);
      const group = match ? "영진닷컴 " + match[1] + "년" : sourceLabels[bank.source];
      const title = match ? match[1] + "년 " + match[2] + "회" : bank.title;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push('<option value="' + escape(bank.id) + '" data-count="' + bank.questions.length + '">' + escape(title) + '</option>');
    }
    const options = [...groups].map(([label, rounds]) =>
      '<optgroup label="' + escape(label) + '">' + rounds.join("") + '</optgroup>').join("");
    const item = cur && sessionAvailable() && question();
    const resume = item ? '<section class="resume"><div><strong>' + escape(item.bankTitle) +
      '</strong><span>' + escape(modes[modeKey(cur)][0]) + ' · ' + (cur.idx + 1) + ' / ' + cur.ids.length +
      '문항</span></div>' + button("이어서 풀기", "resume") + '</section>' :
      cur ? '<section class="resume"><p role="status">이어 풀기에 필요한 문제 데이터를 불러오지 못했습니다. 기존 진행은 보관 중입니다.</p>' +
        button("다시 불러오기", "reload") + '</section>' :
      damagedCurrent ? '<section class="resume"><p role="status">저장된 풀이 진행을 열 수 없습니다. 새로 시작하더라도 이전 채점 기록은 유지됩니다.</p></section>' : "";
    // A missing resume bank already has its own recovery notice and action.
    const catalogNotice = cur && !item ? "" : !pool.length || incompleteCatalog
      ? '<section class="resume"><p role="status">' + (pool.length
        ? "일부 문제집을 불러오지 못했습니다. 열린 문제집은 풀 수 있습니다."
        : "문제집을 불러오지 못했습니다.") + '</p>' +
        button("다시 불러오기", "reload") + '</section>' : "";
    const mixedCount = [0, 1, 2].reduce((total, subject) =>
      total + Math.min(20, pool.filter(q => q.subject === subject).length), 0);
    const mix = pool.some(q => q.source !== "ai") ? "전체 섞어서 (기출·참고 중심)" : "전체 AI 문제 섞어서";
    render("home", '<section class="setup"><h1 tabindex="-1">연습 시작</h1><span class="setup-illustration" aria-hidden="true"><i></i><i></i><i></i></span>' + resume + catalogNotice +
      (!pool.length ? "" :
        '<form id="setup-form"><label class="field-label" for="round">문제집</label>' +
        '<select id="round" name="round"><option value="all" data-count="' + mixedCount + '">' + mix + '</option>' + options + '</select>' +
        '<fieldset class="mode-list"><legend>풀이 방식</legend>' +
        Object.entries(modes).map(([key, [title, desc]]) =>
          '<label class="mode"><input type="radio" name="mode" value="' + key + '"' +
          (key === "study" ? " checked" : "") + '><span><strong>' + escape(title) + '</strong><small>' +
          escape(desc) + '</small></span></label>').join("") + '</fieldset><div class="start-line">' +
        '<span id="round-count" aria-live="polite">' +
        mixedCount +
        '문항</span><button class="primary" type="submit">풀이 시작</button></div></form>') + '</section>');
  }

  function start(key, questions) {
    if (!matchesSavedSnapshot() || !questions.length) return;
    if (damagedCurrent && !confirm("열 수 없는 기존 풀이 진행을 새 세트로 바꿀까요? 이전 채점 기록은 유지됩니다.")) return;
    if (current() && !confirm("이어서 풀 수 있는 세트가 있습니다. 새 세트를 시작할까요?")) return;
    if (!matchesSavedSnapshot()) return;
    damagedCurrent = false;
    record.current = Core.newSession(key === "exam" ? "exam" : "study", questions, Date.now());
    if (key === "guide") record.current.guide = true;
    save();
    resume();
  }

  function updateExamClock() {
    const cur = current();
    if (timerMark === null || cur?.mode !== "exam") return false;
    const now = performance.now();
    const before = cur.secondsLeft;
    cur.remainingMs = Math.max(0, cur.remainingMs - Math.max(0, now - timerMark));
    cur.secondsLeft = Math.ceil(cur.remainingMs / 1000);
    timerMark = now;
    const counter = root.querySelector("#timer");
    if (counter) counter.textContent = clock(cur.secondsLeft);
    return before !== cur.secondsLeft && Math.floor(before / 10) !== Math.floor(cur.secondsLeft / 10);
  }

  function resume() {
    if (!matchesSavedSnapshot() || !sessionAvailable()) return;
    clearInterval(timer);
    const cur = current();
    if (cur.mode === "exam") {
      const maxMs = Math.max(0, cur.secondsLeft * 1000);
      cur.remainingMs = Number.isFinite(cur.remainingMs)
        ? Math.max(0, Math.min(maxMs, cur.remainingMs)) : maxMs;
      cur.secondsLeft = Math.ceil(cur.remainingMs / 1000);
      if (!cur.secondsLeft) return finish();
    }
    showQuestion(true);
    if (cur.mode === "exam") {
      timerMark = document.hidden ? null : performance.now();
      timer = setInterval(() => {
        if (document.hidden || timerMark === null) return;
        const persist = updateExamClock();
        if (cur.secondsLeft <= 0) return finish();
        if (persist) save();
      }, 250);
    }
  }

  function visual(q) {
    const image = typeof q.image === "string" && /^img\/[\w.-]+$/i.test(q.image) ?
      '<img src="data/' + escape(q.image) + '" alt="문항 ' + q.n + ' 그림">' : "";
    const html = (q.visual ?? "").replace(/<pre>[\s\u200B]*<\/pre>/g, "").replace(/(<img\s+[^>]*?\bsrc\s*=\s*["'])(img\/)/gi, "$1data/$2");
    return image || html ? '<div class="visual">' + html + image + '</div>' : "";
  }

  function zoomButton(q, reviewed) {
    const markup = [q.visual, ...(q.choiceVisuals ?? []), reviewed && q.explanationVisual];
    return (q.image || markup.some(value => /<(?:img|table)\b/i.test(value ?? ""))) ? button("표·그림 확대", "zoom", 'class="zoom-button"') : "";
  }

  function setZoom(value) {
    zoom = value;
    figureContent.style.setProperty("--figure-zoom", zoom / 100);
    figureScale.textContent = zoom + "%";
    smaller.disabled = zoom <= 100;
    larger.disabled = zoom >= 400;
  }

  function fitOpenedFigure() {
    const width = figureStage.clientWidth;
    if (viewer.open && width > 0 && figureContent.style.width !== width + "px") {
      figureContent.style.width = width + "px";
    }
  }

  if (typeof ResizeObserver === "function") new ResizeObserver(fitOpenedFigure).observe(figureStage);
  else window.addEventListener("resize", fitOpenedFigure);

  function openFigures(scope, selected) {
    const figures = selected ? [selected] :
      [...scope.querySelectorAll(".visual")].filter(item => item.querySelector("img,table"));
    if (!figures.length || viewer.open) return;
    figureContent.replaceChildren(...figures.map(figure => {
      const copy = figure.cloneNode(true);
      if (figure.closest(".choice")) {
        const choice = Number(figure.closest(".choice").dataset.index) + 1;
        const label = document.createElement("p");
        label.textContent = "보기 " + choice;
        copy.prepend(label);
      }
      return copy;
    }));
    setZoom(100);
    viewer.showModal();
    fitOpenedFigure();
    figureStage.scrollTo(0, 0);
  }

  smaller.addEventListener("click", () => setZoom(Math.max(100, zoom - 50)));
  larger.addEventListener("click", () => setZoom(Math.min(400, zoom + 50)));

  function showQuestion(enter = false) {
    const cur = current();
    const q = question();
    const key = modeKey(cur);
    const exam = key === "exam";
    const selected = cur.answers[cur.idx];
    if (enter) prior = !exam && selected == null ? { ...record.q[q.id] } : null;
    const reviewed = !exam && (key === "guide" || selected != null);
    const answered = !exam && selected != null;
    const star = !!record.q[q.id]?.star;
    const pct = Math.round((cur.idx + 1) * 100 / cur.ids.length);
    const choices = q.choices.map((choice, i) => {
      const correct = reviewed && q.answer === i;
      const wrong = reviewed && selected === i && !correct;
      const tags = [correct ? "정답" : "", wrong ? "내 답" : "",
        reviewed && prior?.lastChoice === i && selected !== i ? "지난번 내 답" : ""].filter(Boolean).join(" · ");
      return button('<span class="mark">' + (i + 1) + '</span><span class="ctext">' + escape(choice) + visual({ visual: q.choiceVisuals?.[i] }) +
        (tags ? '<small>' + tags + '</small>' : "") + '</span>', "choice",
        'class="choice' + (wrong ? " wrong" : "") + (correct ? " correct" : "") + '" data-index="' + i +
        '" aria-pressed="' + (selected === i) + '"' + (answered ? " disabled" : ""));
    }).join("");
    const controls = exam ?
      button("이전", "prev", cur.idx === 0 ? "disabled" : "") +
      button("다음", "next", cur.idx + 1 === cur.ids.length ? "disabled" : "") +
      button("제출", "submit", 'class="primary"') :
      button(cur.idx + 1 === cur.ids.length ? "결과 보기" : "다음 문제", "next",
        'class="primary"' + (reviewed ? "" : " disabled"));
    const grid = exam ? '<details><summary>문항 이동</summary><div class="grid">' + cur.ids.map((_, i) =>
      button(i + 1, "jump", 'data-index="' + i + '" aria-label="' + (i + 1) + "번 " +
        (cur.answers[i] == null ? "미응답" : "응답") + '" class="' + (cur.answers[i] == null ? "" : "answered") +
        '"' + (i === cur.idx ? ' aria-current="step"' : ""))).join("") + '</div></details>' : "";
    const verdict = selected == null ? "정답 " + (q.answer + 1) + "번" :
      (selected === q.answer ? "정답" : "오답") + " · 정답 " + (q.answer + 1) + "번";
    render("question", '<section class="question-card"><div class="exam-line"><div><p class="subject">' +
      Core.SUBJECTS[q.subject] + '</p><p class="paper-source">' + escape(q.bankTitle) + '</p></div>' +
      (exam ? '<time id="timer" aria-label="남은 시간">' + clock(cur.secondsLeft) + '</time>' :
        '<span class="mtag">' + modes[key][2] + '</span>') + '</div><div class="question-index"><span class="count">문제 ' +
      (cur.idx + 1) + ' / ' + cur.ids.length + '</span>' + button(star ? "★ 별표" : "☆ 별표", "star", 'aria-pressed="' + star + '"') +
      '</div><div class="bar" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' +
      (!exam && prior?.wrong ? '<span class="badge">이전 오답 ' + prior.wrong + '회</span>' : "") +
      '<h1 class="question" tabindex="-1">' + escape(q.text) + '</h1>' + visual(q) + zoomButton(q, reviewed) + choices +
      '<div id="feedback" aria-live="polite">' + (reviewed ? '<section class="explanation"><p class="verdict ' +
        (selected == null ? "" : selected === q.answer ? "ok" : "no") + '">' + verdict + '</p>' + escape(q.explanation) + visual({ visual: q.explanationVisual }) +
        '</section>' : "") + '</div>' + grid + '</section><div class="dock"><div class="actions">' + controls + '</div></div>');
    if (enter) {
      root.scrollTo(0, 0);
      root.querySelector("h1").focus({ preventScroll: true });
    }
  }

  function choose(i) {
    const cur = current();
    const q = question();
    if (!Core.answer(cur, i)) return;
    if (cur.mode === "study") Core.applyAnswer(record, q.id, i, i === q.answer, Date.now());
    save();
    showQuestion();
    if (cur.mode === "study") root.querySelector("#feedback").scrollIntoView({ block: "nearest" });
    root.querySelector(cur.mode === "study" ? '[data-action="next"]' : '[data-action="choice"][data-index="' + i + '"]').focus({ preventScroll: true });
  }

  function move(index) {
    if (index < 0 || index >= current().ids.length) return;
    current().idx = index;
    save();
    showQuestion(true);
  }

  function finish() {
    if (!matchesSavedSnapshot()) return;
    clearInterval(timer);
    timerMark = null;
    // Time can expire with the question's figure viewer open. Close it
    // before changing views so the result heading can receive focus.
    if (viewer.open) viewer.close();
    const cur = current();
    const questions = cur.ids.map(id => byId.get(id));
    const at = Date.now();
    if (cur.mode === "exam") questions.forEach((q, i) =>
      Core.applyAnswer(record, q.id, cur.answers[i], cur.answers[i] === q.answer, at));
    const grade = Core.score(questions, cur.answers);
    Core.addSession(record, { at, mode: cur.mode, bankIds: [...new Set(questions.map(q => q.bankId))],
      scores: Core.SUBJECTS.map((_, i) => grade.perSubject.find(row => row.subject === i)?.score ?? null),
      counts: Core.SUBJECTS.map((_, i) => grade.perSubject.find(row => row.subject === i)?.total ?? 0), passed: grade.passed });
    const incorrect = questions.filter((q, i) => cur.answers[i] != null && cur.answers[i] !== q.answer);
    const unanswered = questions.filter((_, i) => cur.answers[i] == null);
    const wrong = questions.filter((q, i) => cur.answers[i] !== q.answer);
    result = { ...grade, cur, questions, wrong, incorrect, unanswered };
    record.current = null;
    save();
    showResult();
  }

  function showResult(wrongOnly = false) {
    const { cur, questions, wrong, incorrect, unanswered, average, passed, perSubject } = result;
    const exam = cur.mode === "exam";
    const retryActions = !exam
      ? (wrong.length ? button("틀린 문제 다시 풀기", "retry", 'class="primary"') : "")
      : (incorrect.length && unanswered.length ? button("오답·미응답 다시 풀기", "retry", 'class="primary"') : "") +
        (incorrect.length ? button("오답만 다시 풀기", "retry-incorrect", unanswered.length ? "" : 'class="primary"') : "") +
        (unanswered.length ? button("미응답만 다시 풀기", "retry-unanswered", incorrect.length ? "" : 'class="primary"') : "");
    const tally = exam ? "오답 " + incorrect.length + "개 · 미응답 " + unanswered.length +
      "개" : "이번에 틀린 문제 " + wrong.length + "개";
    const review = cur.mode === "exam" ? '<section class="card"><h2>문항별 해설</h2><label><input type="checkbox" id="wrong-only"' +
      (wrongOnly ? " checked" : "") + '> 오답·미응답만 보기</label>' + questions.map((q, i) => {
        const answer = cur.answers[i];
        if (wrongOnly && q.answer === answer) return "";
        return '<details><summary>' + (i + 1) + '. ' + escape(q.text) + '</summary>' + visual(q) + zoomButton(q, true) +
          '<ol>' + q.choices.map((choice, i) => '<li>' + escape(choice) + visual({ visual: q.choiceVisuals?.[i] }) + '</li>').join("") + '</ol><p>내 답 ' +
          (answer == null ? "미응답" : answer + 1 + "번") + ' · 정답 ' + (q.answer + 1) +
          '번</p><div class="explanation">' + escape(q.explanation) + visual({ visual: q.explanationVisual }) + '</div></details>';
      }).join("") + '</section>' : "";
    render("result", '<section class="scorecard"><h1 tabindex="-1">채점 결과</h1><div class="score-line"><div>' +
      '<p class="label">총점 평균</p><p class="score">' + average + '<small>점</small></p></div>' +
      (passed == null ? "" : '<p class="verdict-pill ' + (passed ? "pass" : "fail") + '">' +
      (passed ? "합격" : "불합격") + '</p>') + '</div></section><section class="card">' +
      '<table class="scores"><thead><tr><th scope="col">과목</th><th scope="col">정답</th><th scope="col">점수</th></tr></thead><tbody>' +
      perSubject.map(row => '<tr><th scope="row">' + Core.SUBJECTS[row.subject] + '</th><td>' +
        row.correct + '/' + row.total + '</td><td><strong>' + row.score + '점</strong>' +
        (row.score < 40 ? '<small class="fail">과락</small>' : '') + '</td></tr>').join("") + '</tbody></table>' +
      '<p>' + tally + '</p><div class="actions result-actions">' +
      retryActions + button("홈", "back") + '</div></section>' + review);
  }

  window.appBack = () => {
    // Android Back can arrive before the first catalog has finished loading.
    if (!page) return false;
    if (viewer.open) { viewer.close(); return true; }
    if (page === "home") return false;
    if (page === "question" && !confirm("그만 풀까요? 홈에서 이어서 풀 수 있습니다.")) return true;
    if (page === "question") pauseAndSave();
    home();
    return true;
  };

  homeButton.addEventListener("click", () => window.appBack());
  root.addEventListener("click", event => {
    const image = event.target.closest(".visual img");
    if (image) {
      openFigures(root, image.closest(".visual"));
      return;
    }
    const target = event.target.closest("[data-action]");
    if (!target || !matchesSavedSnapshot()) return;
    if (page === "question" && current()?.mode === "exam") {
      if (updateExamClock()) save();
      if (!current().secondsLeft) return finish();
    }
    const i = Number(target.dataset.index);
    switch (target.dataset.action) {
      case "back": window.appBack(); break;
      case "zoom": openFigures(target.closest("details") ?? target.closest(".question-card") ?? root); break;
      case "resume": resume(); break;
      case "reload": window.location.reload(); break;
      case "choice": choose(i); break;
      case "prev": move(current().idx - 1); break;
      case "jump": move(i); break;
      case "next":
        if (current().idx + 1 === current().ids.length) finish();
        else move(current().idx + 1);
        break;
      case "submit": if (confirm("제출하고 채점할까요?")) finish(); break;
      case "star": {
        const q = question();
        const entry = record.q[q.id] ??= { tries: 0, wrong: 0, streak: 0, star: false };
        entry.star = !entry.star;
        save();
        target.setAttribute("aria-pressed", entry.star);
        target.textContent = entry.star ? "★ 별표" : "☆ 별표";
        break;
      }
      case "retry": start(result.cur.guide ? "guide" : result.cur.mode, result.wrong); break;
      case "retry-incorrect": start("exam", result.incorrect); break;
      case "retry-unanswered": start("exam", result.unanswered); break;
    }
  });
  root.addEventListener("submit", event => {
    if (event.target.id !== "setup-form") return;
    event.preventDefault();
    const data = new FormData(event.target);
    const id = data.get("round");
    start(data.get("mode"), Core.selectQuestions(pool, id === "all" ?
      { bankIds: banks.map(bank => bank.id), subjects: [0, 1, 2], filter: "all", count: 60, order: "random", aiLimit: 4 } :
      { bankIds: [id], subjects: [0, 1, 2], filter: "all", count: "all", order: "original" }, record));
  });
  root.addEventListener("change", event => {
    if (event.target.id === "round") {
      root.querySelector("#round-count").textContent = event.target.selectedOptions[0].dataset.count + "문항";
    }
    if (event.target.id === "wrong-only") {
      showResult(event.target.checked);
      root.querySelector("#wrong-only").focus();
    }
  });
  let shortcutChoice = null;
  document.addEventListener("keydown", event => {
    if (viewer.open || page !== "question" || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (/^[1-4]$/.test(event.key)) {
      event.preventDefault();
      const choice = root.querySelector('[data-action="choice"][data-index="' + (Number(event.key) - 1) + '"]');
      if (!choice || choice.disabled) return;
      choice.click();
      const focused = document.activeElement;
      if (current()?.mode === "exam" && focused?.matches('[data-action="choice"][aria-pressed="true"]')) {
        shortcutChoice = focused;
        focused.addEventListener("blur", () => {
          if (shortcutChoice === focused) shortcutChoice = null;
        }, { once: true });
      }
    } else if (event.key === "Enter") {
      const next = root.querySelector('[data-action="next"]');
      const followsDigit = event.target === shortcutChoice;
      if ((!followsDigit && event.target.closest("button,summary,input")) || !next || next.disabled) return;
      event.preventDefault();
      next.click();
    }
  });
  function pauseAndSave() {
    if (page !== "question" || !matchesSavedSnapshot()) return;
    updateExamClock();
    timerMark = null;
    save();
  }

  function resumeClock() {
    if (!storageConflict && page === "question" && current()?.mode === "exam" && !document.hidden && timerMark === null) {
      if (!current().secondsLeft) finish();
      else timerMark = performance.now();
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pauseAndSave();
    else resumeClock();
  });
  window.addEventListener("storage", event => {
    if (event.storageArea === storage && (event.key === Core.RECORD_KEY || event.key === null)) {
      matchesSavedSnapshot();
    }
  });
  window.addEventListener("pagehide", pauseAndSave);
  window.addEventListener("pageshow", resumeClock);

  async function load() {
    const files = Array.isArray(window.BANK_FILES) ? window.BANK_FILES : [];
    incompleteCatalog = files.length === 0;
    for (const name of files) {
      if (typeof name !== "string" || !/^[\w-]+\.js$/.test(name)) {
        incompleteCatalog = true;
        continue;
      }
      const before = banks.length;
      await new Promise(resolve => {
        const script = document.createElement("script");
        script.src = "data/" + name;
        script.onload = script.onerror = resolve;
        document.head.append(script);
      });
      if (banks.length === before) incompleteCatalog = true;
    }
    pool = Core.buildPool(banks);
    byId = new Map(pool.map(q => [q.id, q]));
    home();
  }
  load();
})();
