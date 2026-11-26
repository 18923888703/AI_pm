/* ============================================================
   App · 路由 / 渲染 / 交互
   ============================================================ */

(function () {
  const $ = function (s) { return document.querySelector(s); };
  const content = $('#content');
  const crumb = $('#crumb');

  let currentTerm = null;      // 当前正在看的术语
  let termEnterAt = 0;
  let searchQuery = '';
  let abortCtl = null;
  let activeRoute = null;
  const practiceAnalysisInFlight = new Map();
  let practiceBreakdownSaveTimer = null;
  let dailyDecompositionSaveTimer = null;
  const dailyDecompositionInFlight = new Map();
  let optionalPracticeSkill = '';
  let optionalPracticeFocus = null;

  const T = function (id) { return window.TERMS.find(function (t) { return t.id === id; }); };
  const STAGE_ICONS = ['🌱', '🔧', '🔄', '🚀', '⚡', '🎯'];
  const stageIcon = function (id) { return STAGE_ICONS[id] || '•'; };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function escAttr(s) { return esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

  function shuffled(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  /** 极简 Markdown：加粗 / 行内代码 / 引用 / 分割线 / 换行 */
  function md(s) {
    let h = esc(String(s || '').replace(/。{2,}/g, '。'));
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    h = h.split('\n').map(function (line) {
      if (/^\s*---\s*$/.test(line)) return '<hr>';
      if (/^\s*>\s?/.test(line)) return '<blockquote>' + line.replace(/^\s*>\s?/, '') + '</blockquote>';
      if (/^\s*·\s?/.test(line)) return '<div style="padding-left:2px">· ' + line.replace(/^\s*·\s?/, '') + '</div>';
      return line;
    }).join('<br>');
    return h;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  function levelPips(n) {
    let s = '';
    for (let i = 1; i <= 5; i++) s += '<span class="pip' + (i <= n ? ' on' : '') + '"></span>';
    return '<span class="lv">' + s + '</span>';
  }

  function masteryDot(id) {
    const k = window.LearnerMemory ? window.LearnerMemory.status(id).key :
      (window.Mem.state.terms[id] && window.Mem.state.terms[id].seen ? 'learning' : 'new');
    return '<span class="dot ' + k + '" title="' + masteryLabel(id).label + '"></span>';
  }

  function masteryLabel(id) {
    if (window.LearnerMemory) {
      const status = window.LearnerMemory.status(id);
      return { k: status.key, label: status.label,
        color: { mastered: 'var(--green)', pending: 'var(--blue)', learning: 'var(--orange)', weak: 'var(--red)', new: 'var(--text-3)' }[status.key] };
    }
    const r = window.Mem.state.terms[id];
    const m = r ? r.mastery : 0;
    const o = { k: 'new', label: '未学习', color: '#91918e' };
    if (!r || !r.seen) return o;
    if (m >= 3.5) return { label: '已掌握', color: '#0f7b6c' };
    if (m >= 2) return { label: '有点模糊', color: '#d9730d' };
    return { label: '还没懂', color: '#e03e3e' };
  }

  /* ============================================================
     学习计划·渲染小件
     ============================================================ */
  const PLAN_TYPE = {
    new: { tag: '新学', cls: 'green' },
    review: { tag: '复习', cls: 'orange' },
    quiz: { tag: '测验', cls: 'purple' },
    checkpoint: { tag: '阶段检查', cls: 'blue' }
  };

  function planItemName(it) {
    if (it.type === 'checkpoint') return it.title || '阶段检查';
    const t = T(it.termId);
    return t ? t.name : (it.title || it.termId || '—');
  }

  /** 这项「还差什么才算出完成」 */
  function planNeedText(it) {
    const n = it.need || {}, p = it.prog || {};
    const out = [];
    if (n.read) out.push(p.read ? '✓ 读过了' : '读一遍');
    if (n.quiz) out.push(p.quiz ? '✓ 答过了' : '做道题');
    if (n.act && !n.quiz) out.push(p.act ? '✓ 表态了' : '答题或表态');
    return out.join(' · ');
  }

  function planItemRow(it, opts) {
    opts = opts || {};
    const meta = PLAN_TYPE[it.type] || PLAN_TYPE.review;
    return '<div class="plan-item' + (it.done ? ' done' : '') + '"' +
      (it.termId ? ' data-goto="term:' + it.termId + '"' : '') + '>' +
      '<span class="plan-check' + (it.done ? ' on' : '') + '" aria-hidden="true">' + (it.done ? '✓' : '') + '</span>' +
      '<div style="flex:1;min-width:0">' +
      '<div class="plan-nm">' + esc(planItemName(it)) +
      ' <span class="tag ' + meta.cls + '">' + meta.tag + '</span>' +
      (it.carried ? '<span class="tag red">昨天顺延</span>' : '') + '</div>' +
      (it.type === 'new' ? '' : '<div class="tiny">' + esc(it.why) + '</div>') +
      (it.done ? '<div class="plan-need ok">已完成</div>' : '<div class="plan-need">' + esc(planNeedText(it)) + '</div>') +
      '</div>' +
      '<span class="tiny" style="flex:0 0 auto">' + it.min + ' 分钟</span>' +
      (opts.nav ? '<span class="plan-go">开始 →</span>' : '') +
      '</div>';
  }

  /** 术语页顶部的「今天这份计划里它是第几项」条带 */
  function planStripHTML(t) {
    const myPlan = window.Mem.planItemsFor(t.id);
    if (!myPlan.length) return '';
    const it = myPlan[0];
    const meta = PLAN_TYPE[it.type] || PLAN_TYPE.review;
    const nb = window.Mem.planNeighbors(t.id);
    return '<div class="plan-strip' + (it.done ? ' done' : '') + '" id="planStrip" data-id="' + it.id + '">' +
      '<span class="ps-i">' + (it.done ? '✓' : (it.carried ? '↩' : '▸')) + '</span>' +
      '<div style="flex:1;min-width:0">' +
      '<div class="ps-top"><b>今日计划 · 第 ' + (nb.index + 1) + ' / ' + nb.total + ' 项</b>' +
      ' <span class="tag ' + meta.cls + '">' + meta.tag + '</span>' +
      (it.carried ? '<span class="tag red">昨天顺延</span>' : '') +
      (it.done ? '<span class="tag green">已完成</span>' : '') + '</div>' +
      '<div class="ps-need tiny">' + (it.done ? '这项已经完成了，可以直接去下一项。' : '还差：' + esc(planNeedText(it))) + '</div>' +
      '</div></div>';
  }

  /** 术语页底部：沿着今天这份计划前后走 */
  function planNavHTML(t) {
    const nb = window.Mem.planNeighbors(t.id);
    if (nb.index < 0) return '';
    const nm = function (x) {
      const tt = T(x.termId); return tt ? tt.name : (x.title || x.termId || '');
    };
    return '<div class="plan-nav">' +
      (nb.prev
        ? '<button class="btn sm ghost" data-goto="term:' + nb.prev.termId + '">← 上一项：' + esc(nm(nb.prev)) + '</button>'
        : '<span class="tiny">这是今天计划里的第一项</span>') +
      (nb.next
        ? '<button class="btn sm primary" data-goto="term:' + nb.next.termId + '">下一项：' + esc(nm(nb.next)) + ' →</button>'
        : '<span class="tiny">这是今天计划里的最后一项</span>') +
      '</div>';
  }

  /** 计划状态变化时，只局部刷新计划相关的 UI，不打断正在做的测验 */
  let lastStripKey = '';
  function updatePlanUI() {
    renderSidebar();
    lastStripKey = '';
    if (!currentTerm) { render(); return; }
    const strip = document.querySelector('#planStrip');
    const sh = planStripHTML(currentTerm);
    if (strip) { if (sh) strip.outerHTML = sh; else strip.remove(); }
    else if (sh) {
      const head = document.querySelector('.term-head');
      if (head) head.insertAdjacentHTML('afterend', sh);
    }
    const nav = document.querySelector('.plan-nav');
    const nh = planNavHTML(currentTerm);
    if (nav) { if (nh) nav.outerHTML = nh; else nav.remove(); }
    else if (nh) {
      const fb = document.querySelector('.feedback');
      if (fb) fb.insertAdjacentHTML('afterend', nh);
    }
    a11yPass();
  }

  /** 心跳：把阅读时长记进去，并让条带上的「还差什么」实时更新 */
  function syncStripText() {
    const strip = document.querySelector('#planStrip');
    if (!strip || !currentTerm) return;
    const items = window.Mem.planItemsFor(currentTerm.id);
    if (!items.length) return;
    const it = items[0];
    const key = it.id + '|' + it.done + '|' + planNeedText(it);
    if (key === lastStripKey) return;
    lastStripKey = key;
    if (it.done) { updatePlanUI(); return; }
    const n = strip.querySelector('.ps-need');
    if (n) n.textContent = '还差：' + planNeedText(it);
  }

  /** 刚做完某项时给一句反馈 */
  function checkPlanDone(termId) {
    const items = window.Mem.planItemsFor(termId);
    const just = items.filter(function (i) { return i.done && i.doneAt && Date.now() - i.doneAt < 4000; });
    if (!just.length) return false;
    const p = window.Mem.plan();
    toast(p.allDone
      ? '🎉 今天的计划全部完成了'
      : '今日计划 ' + p.doneCount + '/' + p.total + ' 项完成 · 还剩 ' + p.remainMin + ' 分钟');
    return true;
  }

  /* ============================================================
     侧栏
     ============================================================ */
  function renderSidebar() {
    const kbCount = $('#kbCount');
    if (kbCount) kbCount.textContent = String((window.KNOWLEDGE_BASE || []).length);
    const rq = window.SpacedReview.due();
    const rc = $('#reviewCount');
    if (rc) { rc.textContent = rq.length ? String(rq.length) : ''; rc.className = 'nav-count' + (rq.length ? ' hot' : ''); }

    const practice = window.Lab.practiceProgress();
    const practiceCount = $('#practiceCount');
    if (practiceCount) practiceCount.textContent = practice.done + '/' + practice.total;
    const interviewScore = $('#interviewScore');
    const interview = window.Lab.interview();
    const lastInterview = (interview.history || []).slice(-1)[0];
    if (interviewScore) interviewScore.textContent = interview.result ? interview.result.score :
      (interview.startedAt && !interview.completedAt ? '测评中' : (lastInterview ? lastInterview.score : '未测'));
  }

  function syncLabel() {
    const st = window.Store;
    if (!st.handle) return st.support().usable ? '本地存储 · 未同步' : '本地存储';
    const map = { syncing: '同步中…', synced: '已同步 · ' + timeAgo(st.lastSync), error: '同步失败' };
    return '<span style="color:' + (st.status === 'error' ? 'var(--red)' : 'var(--green)') + '">' +
      (map[st.status] || '本地存储') + '</span>';
  }

  /* ============================================================
     视图：学习计划（完整课表）
     ============================================================ */
  function viewPlan() {
    const sy = window.Mem.syllabus();
    const pd = window.Mem.plan();
    const cpCount = sy.lessons.filter(function (l) { return l.kind === 'checkpoint'; }).length;

    let html = '<div class="page"><h1>学习计划</h1>' +
      '<p class="lead">这是一份<b>有顺序的课表</b>：' + sy.realTotal + ' 节课 + ' + cpCount +
      ' 个阶段检查点，覆盖 ' + sy.totalTerms + ' 个概念。<br>' +
      '它决定你每天往前学什么；已经学过但还没掌握的，交给复习队列回头补 —— 两条线互不干扰。</p>';

    html += interviewPlanHTML(true);

    /* ---------- 总览 ---------- */
    html += '<div class="syl-top">' +
      '<div class="syl-card"><div class="l">当前进度</div>' +
      '<div class="n">' + sy.realNo + '<span>/' + sy.realTotal + '</span></div>' +
      '<div class="s">' + (sy.finished ? '已全部结业' : esc(sy.cur ? sy.cur.title : '')) + '</div></div>' +
      '<div class="syl-card"><div class="l">已学概念</div>' +
      '<div class="n">' + sy.learnedCount + '<span>/' + sy.totalTerms + '</span></div>' +
      '<div class="s">还剩 ' + sy.remainTerms + ' 个</div></div>' +
      '<div class="syl-card"><div class="l">按你的节奏</div>' +
      '<div class="n">' + sy.etaDays + '<span>天</span></div>' +
      '<div class="s">每天约 ' + sy.pace + ' 个概念 · 课程合计 ' + sy.totalMin + ' 分钟</div></div>' +
      '<div class="syl-card"><div class="l">今日清单</div>' +
      '<div class="n">' + pd.doneCount + '<span>/' + pd.total + '</span></div>' +
      '<div class="s">' + (pd.allDone ? '已完成 ✅' : '还剩 ' + pd.remainMin + ' 分钟') + '</div></div>' +
      '</div>';

    html += '<div class="bar" style="height:8px;margin:4px 0 2px"><i style="width:' +
      Math.round(sy.learnedCount / sy.totalTerms * 100) + '%;background:#0f7b6c"></i></div>' +
      '<div class="tiny" style="margin-bottom:22px">整体完成 ' +
      Math.round(sy.learnedCount / sy.totalTerms * 100) + '%</div>';

    /* ---------- 最近 7 天 ---------- */
    html += '<h2>最近 7 天</h2><div class="week-strip">';
    sy.week.forEach(function (d) {
      const full = d.total > 0 && d.done >= d.total;
      const none = d.total === 0;
      html += '<div class="week-day' + (d.isToday ? ' today' : '') + (full ? ' full' : '') + (none ? ' none' : '') + '">' +
        '<div class="wd">' + d.wd + '</div>' +
        '<div class="wn">' + (none ? '—' : d.done + '/' + d.total) + '</div>' +
        (d.isToday ? '<div class="wt">今天</div>' : '') +
        '</div>';
    });
    html += '</div>';
    const done7 = sy.week.reduce(function (a, d) { return a + d.done; }, 0);
    const tot7 = sy.week.reduce(function (a, d) { return a + d.total; }, 0);
    html += '<div class="tiny" style="margin-top:-8px">近 7 天完成 ' + done7 + ' / ' + tot7 +
      ' 项' + (tot7 ? '（完成率 ' + Math.round(done7 / tot7 * 100) + '%）' : '') + '</div>';

    /* ---------- 课表 ---------- */
    sy.byStage.forEach(function (sg) {
      html += '<div class="divider"></div><h2>' +
        '<span class="nav-ico">' + stageIcon(sg.stage.id) + '</span> ' +
        '阶段 ' + (sg.stage.id + 1) + ' · ' + esc(sg.stage.name) +
        ' <span class="tag' + (sg.done ? ' green' : '') + '">' + sg.gotTerms + '/' + sg.totalTerms + ' 概念</span></h2>' +
        '<p class="lead" style="margin-top:-6px">' + esc(sg.stage.desc) + '</p>';

      html += '<div class="lesson-list">';
      sg.lessons.forEach(function (l) {
        const nextId = l.ids.find(function (id) { return !window.Mem.graduated(id); });
        const target = nextId || l.ids[0];
        const isCp = l.kind === 'checkpoint';
        html += '<div class="lesson' + (l.done ? ' done' : '') + (l.current ? ' cur' : '') + '" data-goto="term:' + target + '">' +
          '<div class="lesson-no">' + (isCp ? '🏁' : l.no) + '</div>' +
          '<div style="flex:1;min-width:0">' +
          '<div class="lesson-t">' + esc(l.title) +
          (l.current ? '<span class="tag green">正在学</span>' : (l.done ? '<span class="tag">已完成</span>' : '')) +
          (isCp ? '<span class="tag blue">检查点</span>' : '') + '</div>' +
          '<div class="tiny">' + esc(l.goal) + '</div>' +
          '<div class="lesson-terms">' + l.ids.map(function (id) {
            const t = T(id); if (!t) return '';
            return '<span class="lt' + (window.Mem.graduated(id) ? ' ok' : '') + '">' + masteryDot(id) + esc(t.name) + '</span>';
          }).join('') + '</div>' +
          '</div>' +
          '<div style="flex:0 0 92px;text-align:right">' +
          '<div class="bar" style="margin-bottom:4px"><i style="width:' + l.pct + '%;background:' +
          (l.done ? '#0f7b6c' : l.current ? '#2383e2' : '#d9d9d7') + '"></i></div>' +
          '<div class="tiny">' + l.got + '/' + l.total + ' · 约 ' + l.min + ' 分钟</div>' +
          '</div></div>';
      });
      html += '</div>';
    });

    html += '<div class="divider"></div>' +
      '<div class="callout"><span class="emo">🧭</span><div class="ct"><b>这份计划是怎么跟着你变的</b><br>' +
      '· 每天推进几个概念，取决于你的<b>单次学习时长</b>习惯（现在是 ' + sy.pace + ' 个/天）<br>' +
      '· 某类概念连续卡住 → 自动切到<b>小白模式</b>并在这份课表里插补先修项<br>' +
      '· 一天没做完 → 没完成的项目会自动排到明天的<b>最前面</b><br>' +
      '· 计划按天冻结保存，可以随时在「设置与记忆」里导出、或在另一台设备同步回来</div></div>';

    return html + '</div>';
  }

  /* ============================================================
     视图：今日学习
     ============================================================ */
  function viewHome() {
    const hp = window.Mem.habits();
    const pd = window.Mem.plan();
    const sy = window.Mem.syllabus();
    const grouped = {};
    pd.items.filter(function (i) { return i.termId; }).forEach(function (it) {
      if (!grouped[it.termId] || (!it.done && grouped[it.termId].done)) grouped[it.termId] = it;
    });
    const todayItems = Object.keys(grouped).map(function (id) { return grouped[id]; });
    const pending = todayItems.filter(function (i) { return !i.done; });
    const completed = todayItems.filter(function (i) { return i.done; });
    const firstUndone = pending[0] || null;
    const displayRemainMin = pending.reduce(function (sum, it) { return sum + (it.min || 0); }, 0);
    const overall = Math.round(sy.learnedCount / sy.totalTerms * 100);
    const dailySession = window.LearningQuiz.daily();
    const dailyResult = window.LearningQuiz.dailyResult();
    const dailyWrongIds = dailyResult ? Array.from(new Set((dailySession.responses || []).filter(function (r) { return !r.correct; }).map(function (r) { return r.termId; }))) : [];
    const dailyWrongNames = dailyWrongIds.map(T).filter(Boolean).map(function (term) { return term.name; });
    const reinforcement = dailyResult ? window.LearningQuiz.reinforcementProgress() : null;
    const reviewSession = window.LearningQuiz.practice();
    const reviewOngoing = !!(dailySession && reviewSession && !reviewSession.completedAt && reviewSession.date === dailySession.date &&
      (reviewSession.sourceDailyDate === dailySession.date || (!reviewSession.sourceDailyDate && dailyWrongIds.length &&
        reviewSession.focusIds.length === dailyWrongIds.length && reviewSession.focusIds.every(function (id) { return dailyWrongIds.includes(id); }))));

    let focusHTML;
    if (dailyResult) {
      if (dailyWrongIds.length && !reinforcement.completedRounds) {
        focusHTML = '<section class="home-next home-review-state"><div><span class="tag orange">等待巩固</span>' +
          '<h2>' + dailyWrongIds.length + ' 个知识点需要巩固</h2><p>主要知识点：' + esc(dailyWrongNames.join('、')) +
          '。先看每道错题的解析，再进入两轮变式练习。</p></div>' +
          (reviewOngoing ? '<button class="btn primary" data-route="reinforce">继续巩固 →</button>' :
            '<button class="btn primary" data-route="learn">查看错题与巩固 →</button>') + '</section>';
      } else {
        const reviewText = !dailyWrongIds.length ? '本轮全部答对。首次答对率 100%，长期掌握仍由跨日复测确认。' :
          reinforcement.verified ? '首次答对率 ' + dailyResult.score + '%；完成至少两轮变式巩固，巩固正确率 ' + reinforcement.score + '%。' :
            '首次答对率 ' + dailyResult.score + '%；已完成 ' + reinforcement.completedRounds + '/2 轮变式巩固，继续练习入口在今日报告中。';
        focusHTML = '<section class="home-next home-progress-state"><div><span class="tag green">今日学习完成</span>' +
          '<h2>今天的学习进度</h2><p>' + reviewText + '</p></div>' +
          (reviewOngoing ? '<button class="btn primary" data-route="reinforce">继续巩固 →</button>' :
            '<button class="btn" data-route="learn">查看今日报告 →</button>') + '</section>';
      }
    } else {
      focusHTML = '<section class="home-next"><div><span class="tag">' + (pd.lessonKind === 'checkpoint' ? '阶段检查' : '第 ' + sy.realNo + ' 课') + '</span>' +
        '<h2>' + esc(pd.lessonTitle) + '</h2><p>' + esc(pd.lessonGoal) + '</p></div>' +
        (dailySession && !dailySession.completedAt ? '<button class="btn primary" data-route="learn">继续答题 →</button>' :
          firstUndone ? '<button class="btn primary" data-learn-start="1">' + (completed.length ? '继续学习' : '开始学习') + ' →</button>' :
          '<button class="btn" data-route="path">查看学习路径</button>') + '</section>';
    }

    const finalMetric = dailyResult && dailyWrongIds.length && reinforcement.completedRounds
      ? { value: reinforcement.verified ? reinforcement.score + '%' : reinforcement.completedRounds + '/2',
        label: reinforcement.verified ? '巩固正确率' : '巩固进度' }
      : { value: dailyResult ? dailyResult.score + '%' : '—', label: '首次答对率' };
    let html = '<div class="page home-focus"><h1>' + (dailyResult ? '今日学习进度' : pd.allDone ? '今天完成了' : '今天继续向前') + '</h1>' +
      '<p class="lead">' + esc(pd.lessonTitle) + '</p>' +
      '<div class="home-data-strip">' +
      '<div><b>' + completed.length + '/' + todayItems.length + '</b><span>今日完成</span></div>' +
      '<div><b>' + displayRemainMin + '</b><span>剩余分钟</span></div>' +
      '<div><b>' + Math.max(1, hp.streak) + '</b><span>连续天数</span></div>' +
      '<div><b>' + overall + '%</b><span>课程进度</span></div>' +
      '<div><b>' + finalMetric.value + '</b><span>' + finalMetric.label + '</span></div></div>' + focusHTML;

    if (pending.length) {
      html += '<div class="home-tag-section"><h2>待学习</h2><div class="knowledge-tags">' + pending.map(function (it) {
        return '<span class="knowledge-tag pending">' + esc(planItemName(it)) + '</span>';
      }).join('') + '</div></div>';
    }
    if (completed.length) {
      html += '<div class="home-tag-section completed"><h2>今天已完成</h2><div class="knowledge-tags">' + completed.map(function (it) {
        return '<span class="knowledge-tag done">✓ ' + esc(planItemName(it)) + '</span>';
      }).join('') + '</div></div>';
    }
    if (pd.carriedCount) html += '<p class="tiny home-carry">昨天未完成的 ' + pd.carriedCount + ' 项已自动顺延到今天。</p>';
    return html + '</div>';
  }

  function answerExplanationHTML(f) {
    // 学习题使用稳定题目与选项 ID 重新生成解析，避免旧缓存沿用已过时的变式讲法。
    if (f.termId && window.LearningQuiz && window.Explanations) {
      const term = T(f.termId);
      const question = window.LearningQuiz.bank(f.termId).find(function (q) { return q.id === f.questionId; });
      if (term && question) f = Object.assign({}, f, window.Explanations.learning(question, term, f.selectedOptionId));
    }
    let html = '<div class="answer-explanation ' + (f.correct ? 'is-correct' : 'is-wrong') + '">' +
      (f.showQuestionPrompt && f.questionPrompt ? '<div class="answer-question-context"><span>' + esc(f.variantLabel || '本题') + '</span><b>' + esc(f.questionPrompt) + '</b></div>' : '') +
      '<div class="answer-verdict"><b>' + (f.correct ? '判断正确' : '这道题答错了') + '</b><span>' +
      (f.correct ? '看看判断依据，确认自己也能解释原因。' : '看清选项的差异，再用具体场景理解。') + '</span></div>' +
      '<div class="answer-compare"><div><span>你的选择</span><p>' + esc(f.selectedOptionText || '—') + '</p></div>' +
      '<div><span>正确答案</span><p>' + esc(f.correctOptionText || '—') + '</p></div></div>' +
      (!f.correct && f.selectedReason ? '<div class="answer-reason answer-selected-reason"><b>你选的这一项，具体错在哪里</b><p>' + md(f.selectedReason) + '</p></div>' : '') +
      '<div class="answer-reason"><b>正确答案为什么成立</b><p>' + md(f.correctReason || f.explanation || '') + '</p></div>';
    const teach = f.teaching;
    if (teach) {
      html += '<section class="answer-teaching"><h3>把「' + esc(teach.name) + '」讲明白</h3>' +
        '<p class="answer-definition">' + md(teach.summary) + '</p>' +
        (teach.analogy ? '<div class="answer-story"><b>换成生活中的例子</b><p>' + md(teach.analogy) + '</p></div>' : '') +
        '<h4>分几步理解</h4><ol class="answer-steps">' + (teach.steps || []).map(function (step) { return '<li>' + md(step) + '</li>'; }).join('') + '</ol>' +
        '<div class="answer-story"><b>放到具体场景里</b><p>' + md(teach.scenario) + '</p></div>' +
        (teach.application ? '<div class="answer-reason"><b>做产品时如何判断</b><p>' + md(teach.application) + '</p></div>' : '') +
        '<div class="answer-memory"><b>下次遇到类似题，记住这句话</b><p>' + md(teach.memory || teach.summary) + '</p></div></section>';
      if (teach.contrasts && teach.contrasts.length) {
        html += '<details class="answer-options-detail"><summary>容易混淆的概念，分别解决什么</summary><dl class="answer-contrasts">' + teach.contrasts.map(function (x) {
          return '<dt>' + esc(x.name) + '</dt><dd>' + md(x.meaning) + '</dd>';
        }).join('') + '</dl></details>';
      }
    } else if (f.conceptSummary) html += '<div class="answer-memory"><b>一句话记住「' + esc(f.conceptName) + '」</b><p>' + md(f.conceptSummary) + '</p></div>';
    if (f.optionReviews && f.optionReviews.length) {
      html += '<details class="answer-options-detail"><summary>逐项看其他选项为什么对或错</summary><div>' + f.optionReviews.map(function (o) {
        return '<div class="answer-option-review"><b>' + (o.correct ? '正确选项' : '错误选项') + (o.selected ? ' · 你的选择' : '') + '</b><p>' + esc(o.text) + '</p><p class="answer-option-reason">' + md(o.reason) + '</p></div>';
      }).join('') + '</div></details>';
    }
    if (!f.correct && f.pitfall) html += '<div class="answer-reason"><b>再提醒一个常见误区</b><p>' + md(f.pitfall) + '</p></div>';
    return html + '</div>';
  }

  function aiHelpRow(kind, id, termId, answered, selectedId, optionIds) {
    const full = kind === 'term' || kind === 'kb-topic';
    if (!full && !window.AIHelp.canAskQuestion(answered)) return '';
    return '<div class="ai-help-row"><button type="button" class="btn sm ai-help-trigger" data-ai-help-kind="' + escAttr(kind) +
      '" data-ai-help-id="' + escAttr(id) + '"' + (termId ? ' data-ai-help-term="' + escAttr(termId) + '"' : '') +
      (answered ? ' data-ai-help-answered="1"' : '') + (selectedId != null ? ' data-ai-help-selected="' + escAttr(selectedId) + '"' : '') +
      (Array.isArray(optionIds) ? ' data-ai-help-order="' + escAttr(optionIds.join(',')) + '"' : '') +
      '>✦ ' + (full ? '问 AI 讲明白' : '问 AI 解析这道题') + '</button>' +
      '<span>' + (full ? '结合当前内容自由提问' : '结合你的作答解释判断依据') + '</span></div>';
  }

  function learningAdviceHTML(responses, allIds, practiceMode, ctaLabel) {
    const wrongIds = Array.from(new Set((responses || []).filter(function (r) { return !r.correct; }).map(function (r) { return r.termId; })));
    const focusIds = wrongIds.length ? wrongIds : (allIds || []).slice();
    const grouped = {};
    wrongIds.forEach(function (id) {
      const term = T(id);
      if (!term) return;
      if (!grouped[term.cat]) grouped[term.cat] = [];
      grouped[term.cat].push(term);
    });
    let html = '<section class="daily-advice"><h2>' + (wrongIds.length ? '建议重点巩固' : '继续做变式复测') + '</h2>';
    if (wrongIds.length) {
      html += '<p class="lead">本轮有 ' + wrongIds.length + ' 个知识点需要巩固。先看错题解析，再换一种情境验证自己是否真正理解。</p>';
      Object.keys(grouped).sort(function (a, b) { return grouped[b].length - grouped[a].length; }).forEach(function (cat) {
        html += '<div class="daily-advice-group"><div class="daily-advice-heading"><b>' + esc(window.CATS[cat].name) + '</b><span>' + grouped[cat].length + ' 个知识点</span></div>';
        grouped[cat].forEach(function (term) {
          const related = window.KnowledgeRelations.forTerm(term.id);
          const before = related.prerequisite[0];
          html += '<div class="daily-advice-row"><button type="button" data-goto="term:' + escAttr(term.id) + '">' + esc(term.name) + ' →</button>' +
            (before ? '<span>关联先修「' + esc(before.name) + '」：' + esc(before.reason) + '</span>' : '<span>' + esc(term.one) + '</span>') + '</div>';
        });
        html += '</div>';
      });
    } else {
      html += '<p class="lead">本轮题目全部答对。可以继续用不同问法和边界场景复测，确认自己能把概念用到实际问题里。</p>';
    }
    if (focusIds.length && ctaLabel !== false) html += '<div class="daily-advice-actions"><button type="button" class="btn primary" data-review-start="1">' +
      (ctaLabel || (practiceMode && wrongIds.length ? '针对本轮错题再练一组' : '开始针对性巩固练习')) + ' →</button>' +
      '<span>每个重点知识点抽 2 道变式题，共 ' + (focusIds.length * 2) + ' 题；单独记录练习结果。</span></div>';
    return html + '</section>';
  }

  function reinforcementSummaryHTML(progress) {
    if (!progress || !progress.wrongIds.length) return '';
    let html = '<section class="reinforcement-evidence"><div class="reinforcement-evidence-head"><div><span class="tag blue">变式巩固</span>' +
      '<h2>巩固进度与证据</h2></div><strong>' + (progress.verified ? progress.score + '%' : progress.completedRounds + '/2 轮') + '</strong></div>' +
      '<p>' + (progress.verified ? '每个原错题知识点已完成至少两轮；这里统计巩固题的正确率，仍需跨日复测确认长期掌握。' :
        '每个原错题知识点至少完成两轮后，才显示巩固正确率。首次答题成绩不被覆盖。') + '</p><div class="reinforcement-terms">';
    progress.perTerm.forEach(function (item) {
      const term = T(item.termId);
      html += '<div><span>' + esc(term ? term.name : item.termId) + '</span><b>' +
        (item.rounds >= 2 ? item.score + '% · ' + item.rounds + ' 轮' : Math.min(item.rounds, 2) + '/2 轮') +
        '</b></div>';
    });
    return html + '</div>' + (progress.verified && progress.needsWork.length
      ? '<p class="reinforcement-next">建议继续补强：' + esc(progress.needsWork.map(function (id) { const t = T(id); return t ? t.name : id; }).join('、')) + '。</p>' : '') + '</section>';
  }

  function orderedLearningQuestion(question, ref) {
    if (!question || !ref || !Array.isArray(ref.optionIds)) return question;
    const options = ref.optionIds.map(function (id) { return question.options.find(function (o) { return o.id === id; }); });
    return options.length === question.options.length && options.every(Boolean)
      ? Object.assign({}, question, { options: options }) : question;
  }

  function wrongAnswerReviewHTML(session) {
    const wrong = (session.responses || []).filter(function (response) { return !response.correct; });
    if (!wrong.length) return '';
    let html = '<section class="daily-wrong-review"><h2>错题逐题查看</h2><p class="tiny">展开可看当时选项、判断依据和具体场景；点知识点可重新学习。</p>';
    wrong.forEach(function (response) {
      const term = T(response.termId);
      const source = window.LearningQuiz.bank(response.termId).find(function (item) { return item.id === response.questionId; });
      const ref = (session.questions || []).find(function (item) { return item.termId === response.termId && item.questionId === response.questionId; });
      const q = orderedLearningQuestion(source, ref);
      if (!term || !q) return;
      const selected = q.options.find(function (option) { return option.id === response.selectedOptionId; });
      const correct = q.options.find(function (option) { return option.id === q.correctOptionId; });
      const details = window.Explanations.learning(q, term, response.selectedOptionId);
      html += '<details class="daily-wrong-item"><summary><b>' + esc(term.name) + '</b><span>' + esc(q.prompt) + '</span></summary>' +
        answerExplanationHTML(Object.assign({ correct: false, termId: term.id, questionId: q.id,
          selectedOptionId: response.selectedOptionId || '',
          selectedOptionText: selected ? selected.text : '旧记录未保存所选选项',
          correctOptionText: correct ? correct.text : '', explanation: q.explanation,
          pitfall: term.pitfalls && term.pitfalls[0] || '' }, details)) +
        aiHelpRow('learning', q.id, term.id, true, response.selectedOptionId, ref && ref.optionIds) +
        '<button type="button" class="btn sm" data-goto="term:' + escAttr(term.id) + '">重新理解「' + esc(term.name) + '」 →</button></details>';
    });
    return html + '</section>';
  }

  function finalAnswerReviewHTML(session) {
    if (!session.feedback) return '';
    const last = session.questions[session.questions.length - 1];
    const question = orderedLearningQuestion(window.LearningQuiz.bank(last.termId).find(function (q) { return q.id === last.questionId; }), last);
    return '<details class="final-answer-review" open><summary>最后一题解析' +
      (question ? ' · ' + esc(question.prompt) : '') + '</summary>' +
      answerExplanationHTML(session.feedback) + (question ? aiHelpRow('learning', question.id, last.termId, true, session.feedback.selectedOptionId, last.optionIds) : '') + '</details>';
  }

  function roundAnswerReviewHTML(session) {
    const responses = session && session.responses || [];
    if (!responses.length) return '';
    const firstWrong = responses.findIndex(function (r) { return !r.correct; });
    let html = '<section class="round-answer-review"><h2>本轮逐题解析</h2>' +
      '<p class="tiny">按实际抽到的变式题逐题查看；每题的判断依据和误选原因都与该题对应。</p>';
    responses.forEach(function (response, index) {
      const term = T(response.termId);
      const source = term && window.LearningQuiz.bank(response.termId).find(function (q) { return q.id === response.questionId; });
      const ref = session.questions && session.questions[index] && session.questions[index].questionId === response.questionId
        ? session.questions[index] : (session.questions || []).find(function (item) {
          return item.termId === response.termId && item.questionId === response.questionId;
        });
      const question = orderedLearningQuestion(source, ref);
      if (!question) {
        html += '<details class="round-answer-item"><summary><b>第 ' + (index + 1) + ' 题 · 旧题版本已更新</b></summary>' +
          '<p class="tiny">这条历史作答已保留，但原题内容已变更，无法生成准确的逐项解析。</p></details>';
        return;
      }
      const selected = question.options.find(function (o) { return o.id === response.selectedOptionId; });
      const correct = question.options.find(function (o) { return o.id === question.correctOptionId; });
      const detail = window.Explanations.learning(question, term, response.selectedOptionId || '');
      const feedback = Object.assign({ correct: !!response.correct, termId: term.id, questionId: question.id,
        selectedOptionId: response.selectedOptionId || '',
        selectedOptionText: selected ? selected.text : '旧记录未保存所选选项',
        correctOptionText: correct ? correct.text : '', explanation: question.explanation,
        pitfall: question.variantType === 'pitfall' ? '' : term.pitfalls && term.pitfalls[0] || '', showQuestionPrompt: true }, detail);
      html += '<details class="round-answer-item"' + (index === firstWrong ? ' open' : '') + '><summary>' +
        '<span class="tag ' + (response.correct ? 'green' : 'red') + '">' + (response.correct ? '答对' : '答错') + '</span>' +
        '<b>第 ' + (index + 1) + ' 题 · ' + esc(question.prompt) + '</b><small>' + esc(term.name) + '</small></summary>' +
        answerExplanationHTML(feedback) + aiHelpRow('learning', question.id, term.id, true, response.selectedOptionId,
          ref && ref.optionIds) + '</details>';
    });
    return html + '</section>';
  }

  function viewLearn() {
    let session = window.LearningQuiz.daily();
    if (!session) {
      const todayPlanItems = window.Mem.plan().items.filter(function (it) { return !it.done && it.termId; });
      const ids = todayPlanItems.map(function (it) { return it.termId; });
      const requiredIds = todayPlanItems.filter(function (it) { return it.type === 'new'; }).map(function (it) { return it.termId; });
      session = window.LearningQuiz.startDaily(ids, requiredIds);
    }
    if (!session || !session.questions.length) {
      return '<div class="page assessment-page"><div class="empty">今天没有待完成的知识点。<br><br><button class="btn" data-route="home">返回今日学习</button></div></div>';
    }
    if (session.completedAt && session.result) {
      const progress = window.LearningQuiz.reinforcementProgress();
      const ongoing = window.LearningQuiz.practice();
      const reviewOngoing = !!(ongoing && !ongoing.completedAt && ongoing.sourceDailyDate === session.date);
      const cta = !progress || !progress.wrongIds.length ? false :
        reviewOngoing ? '继续当前巩固' : progress.verified ? '再练一轮（可选）' : '开始第 ' + (progress.completedRounds + 1) + ' 轮巩固';
      return '<div class="page daily-result"><div class="result-head"><div class="score-disc" style="--score:' + session.result.score + ';--score-color:' + scoreTone(session.result.score) + '"><b>' + session.result.score + '</b><span>/100</span></div>' +
        '<div><h1>今日学习报告</h1><p class="lead">首次答对率 ' + session.result.score + '%，答对 ' + session.result.correct + '/' + session.result.total + ' 题；它不等于稳定掌握。</p>' +
        '<button class="btn" data-route="home">查看今日数据</button></div></div>' +
        reinforcementSummaryHTML(progress) + wrongAnswerReviewHTML(session) +
        learningAdviceHTML(session.responses, session.questions.map(function (q) { return q.termId; }), false, cta) +
        '<h2>今日知识点</h2><div class="knowledge-tags">' +
        session.responses.map(function (r) {
          const term = T(r.termId); return '<span class="knowledge-tag ' + (r.correct ? 'done' : 'pending') + '">' + (r.correct ? '✓ ' : '需复习 · ') + esc(term ? term.name : r.termId) + '</span>';
        }).join('') + '</div>' + finalAnswerReviewHTML(session) + '</div>';
    }
    const q = window.LearningQuiz.dailyQuestion();
    if (!q) return '<div class="page"><div class="empty">学习状态异常，请返回首页重新开始。</div></div>';
    const term = T(q.termId);
    const progress = Math.round(session.responses.length / session.questions.length * 100);
    let html = '<div class="page assessment-page"><div class="assessment-top"><div><span>第 ' + (session.index + 1) + ' / ' + session.questions.length + ' 题</span><b>' + esc(term.name) + '</b></div>' +
      '<div class="assessment-progress" role="progressbar" aria-label="答题进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progress + '"><i style="width:' + progress + '%"></i></div></div>' +
      '<div class="daily-progress-line" aria-live="polite"><span>答题进度</span><b>' + progress + '%</b></div>' +
      '<div class="assessment-card"><div class="assessment-question-meta"><span>今日学习</span>' + (q.review ? '<span class="review">变式复测</span>' : '<span>新知识</span>') + '</div>' +
      '<h1>' + esc(q.prompt) + '</h1><div class="assessment-options">';
    q.options.forEach(function (o, i) {
      let cls = '', disabled = '';
      if (session.feedback) {
        disabled = ' disabled';
        if (o.id === session.feedback.correctOptionId) cls = ' correct';
        else if (o.id === session.feedback.selectedOptionId) cls = ' wrong';
      }
      html += '<button class="' + cls + '" data-learn-answer="' + esc(o.id) + '"' + disabled + '><span>' + 'ABCDE'[i] + '</span>' + esc(o.text) + '</button>';
    });
    html += '</div>';
    if (session.feedback) {
      html += answerExplanationHTML(session.feedback) +
        aiHelpRow('learning', q.id, q.termId, true, session.feedback.selectedOptionId) +
        '<div class="assessment-open-actions"><button class="btn primary" data-learn-next="1">' + (session.index + 1 >= session.questions.length ? '查看今日掌握度' : '下一题 →') + '</button></div>';
    }
    return html + '</div></div>';
  }

  function viewReinforce() {
    const session = window.LearningQuiz.practice();
    if (!session || !session.questions.length) return '<div class="page"><h1>巩固复习</h1><p class="lead">完成今日学习后，可从成绩页启动针对性练习。</p><button class="btn" data-route="learn">返回今日学习</button></div>';
    if (session.completedAt && session.result) {
      const progress = window.LearningQuiz.reinforcementProgress();
      return '<div class="page daily-result"><div class="result-head"><div class="score-disc" style="--score:' + session.result.score + ';--score-color:' + scoreTone(session.result.score) + '"><b>' + session.result.score + '</b><span>/100</span></div>' +
        '<div><h1>巩固练习完成</h1><p class="lead">本轮答对 ' + session.result.correct + '/' + session.result.total + ' 题。' +
        (progress && progress.wrongIds.length ? (progress.verified ? '原错题知识点已完成至少两轮；首次答题成绩保持不变。' :
          '原错题知识点已完成 ' + progress.completedRounds + '/2 轮；首次答题成绩保持不变。') : '本轮成绩单独记录。') + '</p>' +
        '<button class="btn primary" data-route="home">查看今日进度</button></div></div>' +
        reinforcementSummaryHTML(progress) +
        learningAdviceHTML(session.responses, session.focusIds, true, false) +
        (progress && progress.wrongIds.length && (!progress.verified || progress.needsWork.length) ?
          '<button type="button" class="btn" data-review-start="1">' + (progress.verified ? '继续补强薄弱点' : '继续下一轮巩固') + ' →</button>' : '') +
        roundAnswerReviewHTML(session) + '</div>';
    }
    const q = window.LearningQuiz.practiceQuestion();
    if (!q) return '<div class="page"><div class="empty">练习题暂时无法读取。<br><br><button class="btn" data-route="learn">返回今日成绩</button></div></div>';
    const term = T(q.termId);
    const progress = Math.round(session.responses.length / session.questions.length * 100);
    let html = '<div class="page assessment-page"><div class="assessment-top"><div><span>第 ' + (session.index + 1) + ' / ' + session.questions.length + ' 题</span><b>' + esc(term.name) + '</b></div>' +
      '<div class="assessment-progress" role="progressbar" aria-label="巩固练习进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progress + '"><i style="width:' + progress + '%"></i></div></div>' +
      '<div class="daily-progress-line"><span>答题进度</span><b>' + progress + '%</b></div>' +
      '<div class="assessment-card"><div class="assessment-question-meta"><span>针对性巩固</span><span class="review">变式复测</span></div>' +
      '<h1>' + esc(q.prompt) + '</h1><div class="assessment-options">';
    q.options.forEach(function (o, i) {
      const feedback = session.feedback;
      const cls = feedback ? (o.id === feedback.correctOptionId ? ' correct' : o.id === feedback.selectedOptionId ? ' wrong' : '') : '';
      html += '<button class="' + cls + '" data-review-answer="' + escAttr(o.id) + '"' + (feedback ? ' disabled' : '') + '><span>' + 'ABCDE'[i] + '</span>' + esc(o.text) + '</button>';
    });
    html += '</div>' + (session.feedback ? answerExplanationHTML(session.feedback) +
      aiHelpRow('learning', q.id, q.termId, true, session.feedback.selectedOptionId) +
      '<div class="assessment-open-actions"><button class="btn primary" data-review-next="1">' +
      (session.index + 1 >= session.questions.length ? '查看巩固结果' : '下一题 →') + '</button></div>' : '') + '</div></div>';
    return html;
  }

  function viewSpaced() {
    const session = window.LearningQuiz.spaced();
    if (!session || !session.questions.length) return '<div class="page"><h1>到期复测</h1><p class="lead">目前没有到期知识点。复测会在「我的学习」中按时间安排。</p><button class="btn" data-route="review">查看复习安排</button></div>';
    const longTerm = window.SpacedReview.summary();
    if (session.completedAt && session.result) {
      const pending = session.responses.filter(function (r) { return !r.correct; }).length;
      const nextText = longTerm.nextAt ? '下次到期：' + new Date(longTerm.nextAt).toLocaleDateString('zh-CN') + '。' : '';
      return '<div class="page daily-result"><div class="result-head"><div class="score-disc" style="--score:' + session.result.score + ';--score-color:' + scoreTone(session.result.score) + '"><b>' + session.result.score + '</b><span>/100</span></div>' +
        '<div><h1>到期复测完成</h1><p class="lead">本轮答对 ' + session.result.correct + '/' + session.result.total + ' 题。长期掌握度：' +
        (longTerm.score == null ? '待建立' : longTerm.score + '%') + '（已跨日掌握 ' + longTerm.mastered + '/' + longTerm.total + ' 个知识点）。</p>' +
        '<button class="btn" data-route="review">查看下次复测安排</button></div></div>' +
        '<div class="spaced-result-note">' + (pending ? '有 ' + pending + ' 个知识点答错，已安排约 1 天后再测。' :
          '本轮答对会延长复测间隔；首次跨日答对仍需再通过一次不同日期的到期复测。') +
        ' ' + nextText + '</div>' +
        roundAnswerReviewHTML(session) + '</div>';
    }
    const q = window.LearningQuiz.spacedQuestion();
    if (!q) return '<div class="page"><div class="empty">复测题暂时无法读取。<br><br><button class="btn" data-route="review">返回复习安排</button></div></div>';
    const term = T(q.termId);
    const progress = Math.round(session.responses.length / session.questions.length * 100);
    let html = '<div class="page assessment-page"><div class="assessment-top"><div><span>第 ' + (session.index + 1) + ' / ' + session.questions.length + ' 题</span><b>' + esc(term.name) + '</b></div>' +
      '<div class="assessment-progress" role="progressbar" aria-label="到期复测进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progress + '"><i style="width:' + progress + '%"></i></div></div>' +
      '<div class="daily-progress-line"><span>答题进度</span><b>' + progress + '%</b></div>' +
      '<div class="assessment-card"><div class="assessment-question-meta"><span>到期复测</span><span class="review">不同问法</span></div>' +
      '<h1>' + esc(q.prompt) + '</h1><div class="assessment-options">';
    q.options.forEach(function (o, i) {
      const feedback = session.feedback;
      const cls = feedback ? (o.id === feedback.correctOptionId ? ' correct' : o.id === feedback.selectedOptionId ? ' wrong' : '') : '';
      html += '<button class="' + cls + '" data-spaced-answer="' + escAttr(o.id) + '"' + (feedback ? ' disabled' : '') + '><span>' + 'ABCDE'[i] + '</span>' + esc(o.text) + '</button>';
    });
    html += '</div>' + (session.feedback ? answerExplanationHTML(session.feedback) +
      aiHelpRow('learning', q.id, q.termId, true, session.feedback.selectedOptionId) +
      '<div class="assessment-open-actions"><button class="btn primary" data-spaced-next="1">下一题 →</button></div>' : '') + '</div></div>';
    return html;
  }

  function statBox(n, unit, label) {
    return '<div class="habit-box"><div class="hb-n">' + n + '<span>' + unit + '</span></div>' +
      '<div class="tiny">' + label + '</div></div>';
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 6) return '还没睡？';
    if (h < 11) return '早上好';
    if (h < 14) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }

  /* ============================================================
     视图：学习路径
     ============================================================ */
  function viewPath() {
    const sy = window.Mem.syllabus();
    const currentStage = sy.cur ? sy.cur.stage : 0;
    const extensions = window.Curriculum.extension;
    let html = '<div class="page"><h1>学习路径</h1>' +
      '<p class="lead"><b>' + sy.totalTerms + ' 个主课概念，' + extensions.length + ' 个延伸概念，' + window.STAGES.length + ' 个阶段</b>，' +
      '从「AI 到底是什么」一路走到「独立交付一份能上线、可评测、可回滚的 AI 产品方案」。' +
      '建议按顺序学；已经有基础，也可以直接挑工作里卡住的概念。</p>';

    window.STAGES.forEach(function (s) {
      const items = window.TERMS.filter(function (t) { return !t.optional && t.stage === s.id; });
      const done = items.filter(function (t) { return window.Mem.graduated(t.id); }).length;
      html += '<details class="stage-block" id="stage-' + s.id + '"' + (s.id === currentStage ? ' open' : '') + '>' +
        '<summary><span class="stage-index">阶段 ' + (s.id + 1) + '</span>' +
        '<span class="stage-name">' + esc(s.name) + '</span>' +
        '<span class="stage-progress">' + done + ' / ' + items.length + '</span></summary>' +
        '<div class="stage-body"><div class="stage-sub">' + esc(s.desc) + '</div><div class="term-list">';
      items.forEach(function (t) {
        const lv = masteryLabel(t.id);
        html += '<div class="term-row" data-goto="term:' + t.id + '">' + masteryDot(t.id) +
          '<div style="flex:0 0 160px"><div class="nm">' + esc(t.name) + '</div><div class="en">' + esc(t.en) + '</div></div>' +
          '<div class="one">' + esc(t.one) + '</div>' +
          '<span class="tag" style="background:rgba(55,53,47,.05);color:' + lv.color + '">' + lv.label + '</span>' +
          levelPips(t.level) + '</div>';
      });
      html += '</div></div></details>';
    });
    html += '<section class="extension-path"><h2>延伸知识 · ' + extensions.length + ' 个</h2>' +
      '<p class="lead">这些概念可按工作需要单独学习，不改变主课程的完成进度。每个概念都能追问、测验和加入复习。</p>' +
      '<div class="extension-grid">' + extensions.map(function (t) {
        return '<button type="button" data-goto="term:' + escAttr(t.id) + '"><span>' + masteryDot(t.id) +
          '<b>' + esc(t.name) + '</b><small>' + esc(window.STAGES[t.stage].name) + '</small></span>' +
          '<em>' + esc(t.one) + '</em></button>';
      }).join('') + '</div></section>';
    return html + '</div>';
  }

  /* ============================================================
     视图：专题知识库（导入资料的结构化延伸）
     ============================================================ */
  function knowledgeCardHTML(x) {
    return '<article class="kb-card" data-goto="kb/' + escAttr(x.id) + '">' +
      '<span class="kb-category">' + esc(x.category) + '</span><h3>' + esc(x.title) + '</h3>' +
      '<p>' + esc(x.summary) + '</p><span class="kb-more">阅读专题 <span aria-hidden="true">→</span></span></article>';
  }

  function knowledgeBaseMapHTML(categories) {
    const ordered = [categories[0], categories[1], categories[2], categories[7], categories[3], categories[4], categories[5], categories[6]];
    const width = 1180;
    const centers = [];
    let cursorY = 24;
    for (let row = 0; row < 4; row++) {
      const count = Math.max.apply(null, [ordered[row], ordered[row + 4]].map(function (category) {
        return window.KNOWLEDGE_BASE.filter(function (x) { return x.category === category; }).length;
      }));
      const rowHeight = Math.max(230, count * 44 + 24);
      centers.push(cursorY + rowHeight / 2);
      cursorY += rowHeight + 16;
    }
    const height = cursorY + 8;
    const root = { x: 500, y: (height - 68) / 2, w: 180, h: 68 };
    let paths = '', hubs = '', leaves = '';
    ordered.forEach(function (category, index) {
      const items = window.KNOWLEDGE_BASE.filter(function (x) { return x.category === category; });
      const left = index < 4;
      const sideIndex = left ? index : index - 4;
      const centerY = centers[sideIndex];
      const hubX = left ? 250 : 750;
      const hubW = 180, hubH = 46;
      const leafX = left ? 10 : 960;
      const leafW = 210, leafH = 38, gap = 6;
      const total = items.length * leafH + Math.max(0, items.length - 1) * gap;
      const startY = centerY - total / 2;
      const rootEdgeX = left ? root.x : root.x + root.w;
      const hubEdgeX = left ? hubX + hubW : hubX;
      const hubLeafX = left ? hubX : hubX + hubW;
      const leafEdgeX = left ? leafX + leafW : leafX;
      const bendRoot = left ? 462 : 718;
      const bendLeaf = left ? 234 : 946;

      paths += '<path class="kb-map-trunk cat-' + index + '" d="M' + rootEdgeX + ' ' + (root.y + root.h / 2) +
        ' C' + bendRoot + ' ' + (root.y + root.h / 2) + ' ' + bendRoot + ' ' + centerY + ' ' + hubEdgeX + ' ' + centerY + '"/>';
      hubs += '<g class="kb-map-hub cat-' + index + '"><rect x="' + hubX + '" y="' + (centerY - hubH / 2) + '" width="' + hubW + '" height="' + hubH + '" rx="13"/>' +
        '<text x="' + (hubX + hubW / 2) + '" y="' + (centerY + 5) + '" text-anchor="middle">' + esc(category) + '</text>' +
        '<text class="kb-map-count" x="' + (hubX + hubW / 2) + '" y="' + (centerY + 20) + '" text-anchor="middle">' + items.length + ' 个专题</text></g>';
      items.forEach(function (item, itemIndex) {
        const y = startY + itemIndex * (leafH + gap);
        const leafCenterY = y + leafH / 2;
        paths += '<path class="kb-map-link cat-' + index + '" d="M' + hubLeafX + ' ' + centerY +
          ' C' + bendLeaf + ' ' + centerY + ' ' + bendLeaf + ' ' + leafCenterY + ' ' + leafEdgeX + ' ' + leafCenterY + '"/>';
        leaves += '<g class="kb-map-topic cat-' + index + '" role="button" tabindex="0" data-goto="kb/' + escAttr(item.id) +
          '" aria-label="阅读专题：' + escAttr(item.title) + '"><title>' + esc(item.summary) + '</title>' +
          '<rect x="' + leafX + '" y="' + y + '" width="' + leafW + '" height="' + leafH + '" rx="10"/>' +
          '<text x="' + (left ? leafX + leafW - 12 : leafX + 12) + '" y="' + (y + 24) + '" text-anchor="' + (left ? 'end' : 'start') + '">' +
          esc(mindText(item.title, 15)) + '</text></g>';
      });
    });

    return '<section class="kb-overview-map" aria-labelledby="kbMapTitle"><div class="kb-map-head"><div><h2 id="kbMapTitle">知识关联地图</h2>' +
      '<p>从能力分类理解知识结构，点击任一专题节点即可进入学习。</p></div><div class="kb-map-controls" aria-label="移动脑图视图">' +
      '<button type="button" data-kb-pan="-1">← 左侧分支</button><button type="button" data-kb-center="1">回到中心</button><button type="button" data-kb-pan="1">右侧分支 →</button></div></div>' +
      '<div class="kb-overview-map-scroll" tabindex="0" aria-label="AI PM 专题知识库关联脑图，可横向滚动">' +
      '<svg class="kb-overview-map-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="以 AI PM 能力体系为中心，连接八类能力和 ' + window.KNOWLEDGE_BASE.length + ' 个专题的知识脑图">' +
      paths + '<g class="kb-map-root"><rect x="' + root.x + '" y="' + root.y + '" width="' + root.w + '" height="' + root.h + '" rx="18"/>' +
      '<text class="kb-map-root-small" x="' + (root.x + root.w / 2) + '" y="' + (root.y + 24) + '" text-anchor="middle">知识中心</text>' +
      '<text class="kb-map-root-title" x="' + (root.x + root.w / 2) + '" y="' + (root.y + 48) + '" text-anchor="middle">AI PM 能力体系</text></g>' +
      hubs + leaves + '</svg></div><div class="kb-map-hint"><span>技术与工具</span><i></i><b>AI PM 能力体系</b><i></i><span>产品与业务</span></div></section>';
  }

  function viewKnowledgeBase() {
    const categories = window.KnowledgeBase.categories();
    let html = '<div class="page kb-page"><div class="kb-hero"><span class="eyebrow">AI PM KNOWLEDGE BASE</span>' +
      '<h1>专题知识库</h1><p>从导入资料中去重、校正并结构化的延伸内容。它不替代 61 个核心概念，而是帮助你把技术、产品方法和商业判断连起来。</p>' +
      '<div class="kb-stats"><span><b>' + window.KNOWLEDGE_BASE.length + '</b> 个专题</span><span><b>' + categories.length + '</b> 类能力</span><span>已关联课程脑图</span></div></div>' +
      knowledgeBaseMapHTML(categories) + '<div class="kb-list-intro"><h2>全部专题</h2><p>脑图用于理解结构；下方按分类浏览完整解释。</p></div>';
    categories.forEach(function (category) {
      const items = window.KNOWLEDGE_BASE.filter(function (x) { return x.category === category; });
      html += '<section class="kb-section"><div class="kb-section-head"><h2>' + esc(category) + '</h2><span>' + items.length + ' 个专题</span></div>' +
        '<div class="kb-grid">' + items.map(knowledgeCardHTML).join('') + '</div></section>';
    });
    return html + '<div class="kb-source">内容来源：用户导入的知识库与课程资料，各专题注明来源。已做去重、校正与结构化改写；原始文档未直接公开。</div></div>';
  }

  function shuffled(items) {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function knowledgeCheckHTML(x) {
    const peers = window.KNOWLEDGE_BASE.filter(function (p) { return p.id !== x.id; });
    const same = peers.filter(function (p) { return p.category === x.category; });
    const pool = shuffled(same.concat(peers.filter(function (p) { return p.category !== x.category; }))).slice(0, 3);
    const type = Math.floor(Math.random() * 3);
    let prompt, correct, choices;
    if (type === 0) {
      prompt = '下面哪项最准确地概括了「' + x.title + '」？';
      correct = { id: 'correct', text: x.summary, reason: '这项对应当前专题的定义。三个判断要点是：' + x.keyPoints.join('；') + '。' };
      choices = [correct].concat(pool.map(function (p, i) { return { id: 'd' + i, text: p.summary,
        reason: '这项解释的是「' + p.title + '」。它的应用是：' + p.application + '。本题问「' + x.title + '」，需要抓住：' + x.keyPoints[0] + '。' }; }));
    } else if (type === 1) {
      prompt = '在实际产品工作中，哪种做法最符合「' + x.title + '」？';
      correct = { id: 'correct', text: x.application, reason: '这项把专题原则落实为具体操作：' + x.keyPoints.join('；') + '。' };
      choices = [correct].concat(pool.map(function (p, i) { return { id: 'd' + i, text: p.application,
        reason: '这项是「' + p.title + '」的应用场景：' + p.summary + '。它可以在自己的场景中成立，但没有回答当前专题要解决的问题：' + x.summary }; }));
    } else {
      const foreign = pool[0];
      prompt = '下面哪一项不属于「' + x.title + '」的核心判断？';
      correct = { id: 'correct', text: foreign.keyPoints[0], reason: '题目问的是“不属于”。这一项来自「' + foreign.title + '」，而当前专题的核心是：' + x.summary };
      choices = x.keyPoints.map(function (p, i) { return { id: 'p' + i, text: p,
        reason: '题目要求找“不属于”的项。这一项实际是当前专题的核心要点，它与「' + x.title + '」的定义相符：' + x.summary + '。因此不应排除这一项。' }; }).concat([correct]);
    }
    return '<section class="kb-check" data-correct="correct"><div class="sec-h"><span class="ico">✅</span>快速自测 · 每次随机换一种问法</div>' +
      '<h2>' + esc(prompt) + '</h2><div class="kb-check-options">' + shuffled(choices).map(function (o, i) {
        return '<button type="button" data-kb-answer="' + escAttr(o.id) + '" data-answer-text="' + escAttr(o.text) + '" data-answer-reason="' + escAttr(o.reason) + '"><span>' + 'ABCD'[i] + '</span>' + esc(o.text) + '</button>';
      }).join('') + '</div><div class="kb-check-explain" hidden></div></section>';
  }

  function viewKnowledgeTopic(id) {
    const x = window.KnowledgeBase.get(id);
    if (!x) return '<div class="page"><div class="empty">找不到这个知识专题</div></div>';
    const related = x.relatedTerms.map(T).filter(Boolean);
    let html = '<div class="page kb-topic"><button type="button" class="kb-back" data-goto="kb">← 返回专题知识库</button>' +
      '<header><span class="kb-category">' + esc(x.category) + '</span><h1>' + esc(x.title) + '</h1><p class="lead">' + esc(x.summary) + '</p>' +
      aiHelpRow('kb-topic', x.id, '', true) + '</header>' +
      '<section class="kb-takeaway"><span>一句话应用</span><p>' + esc(x.application) + '</p></section>' +
      '<section class="sec"><div class="sec-h"><span class="ico">🧭</span>理解这个专题的三个抓手</div><div class="kb-points">' +
      x.keyPoints.map(function (p, i) { return '<div><b>0' + (i + 1) + '</b><p>' + esc(p) + '</p></div>'; }).join('') + '</div></section>';
    if (related.length) {
      html += '<section class="sec"><div class="sec-h"><span class="ico">🕸️</span>回到核心课程</div><p class="tiny">点击相关概念，继续查看快速理解、随机小测和知识关联脑图。</p>' +
        '<div class="kb-related">' + related.map(function (t) {
          return '<button type="button" data-goto="term:' + escAttr(t.id) + '"><span>' + esc(t.name) + '</span><small>' + esc(t.one) + '</small></button>';
        }).join('') + '</div></section>';
    }
    html += knowledgeCheckHTML(x);
    html += '<div class="kb-source">来源：' + esc(x.sourceRef || '《AI产品经理--知识库》') + '；页面内容为结构化改写，不代表原文逐字转载。</div></div>';
    return html;
  }

  /* ============================================================
     视图：术语词典
     ============================================================ */
  function viewDict() {
    const q = searchQuery.trim().toLowerCase();
    const list = window.TERMS.filter(function (t) {
      if (!q) return true;
      return (t.name + t.en + t.one + t.analogy + t.cat).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return a.stage - b.stage || a.level - b.level; });

    const kbList = (window.KNOWLEDGE_BASE || []).filter(function (x) {
      if (!q) return false;
      return (x.title + x.summary + x.category + (x.keywords || []).join(' ')).toLowerCase().indexOf(q) >= 0;
    });

    let html = '<div class="page"><h1>知识搜索</h1>' +
      '<p class="lead">搜索课程术语与专题知识库。当前包含 <b>' + window.Mem.syllabus().totalTerms + '</b> 个主课概念、<b>' + window.Curriculum.extension.length + '</b> 个延伸概念和 <b>' +
      window.KNOWLEDGE_BASE.length + '</b> 个延伸专题' +
      (q ? '，共匹配 <b>' + (list.length + kbList.length) + '</b> 项' : '') + '。</p>';

    html += '<div class="dict-search"><div class="search-box" style="max-width:340px">' +
      '<span class="ico">🔍</span><input id="dictSearch" placeholder="搜索术语、英文或含义…" value="' + esc(searchQuery) + '"></div></div>';

    html += '<div class="dict-head"><div>术语</div><div>一句话</div><div style="width:80px">掌握度</div></div>';
    if (!list.length) {
      if (!kbList.length) html += '<div class="empty">没有匹配内容，换个词试试</div>';
    } else {
      list.forEach(function (t) {
        const r = window.Mem.state.terms[t.id];
        const m = r ? r.mastery : 0;
        const lv = masteryLabel(t.id);
        html += '<div class="dict-row" data-goto="term:' + t.id + '">' +
          '<div class="d-nm">' + esc(t.name) + '<div class="tiny">' + esc(t.en) + '</div></div>' +
          '<div class="d-one">' + esc(t.one) + '</div>' +
          '<div style="width:80px"><div class="bar" style="margin:0"><i style="width:' + Math.round(m / 5 * 100) + '%;background:' + lv.color + '"></i></div>' +
          '<div class="tiny">' + lv.label + '</div></div></div>';
      });
    }
    if (kbList.length) {
      html += '<h2>专题知识库</h2><div class="kb-grid compact">' + kbList.map(function (x) {
        return knowledgeCardHTML(x);
      }).join('') + '</div>';
    }
    return html + '</div>';
  }

  /* ============================================================
     视图：实战练习
     ============================================================ */
  function practiceStatus(id) {
    const r = window.Lab.practiceRec(id);
    if (window.Lab.practiceDone(id)) return { label: '已完成', cls: 'green' };
    if (window.Lab.practicePhase(id) === 'learn') return { label: '先学案例', cls: '' };
    if (window.Lab.practicePhase(id) === 'breakdown') return { label: '拆解中', cls: 'orange' };
    if ((r.answer || '').trim() || r.decision != null || r.rating != null) return { label: '进行中', cls: 'orange' };
    return { label: '待作答', cls: 'orange' };
  }

  function viewPractice() {
    const pg = window.Lab.practiceProgress();
    const daily = window.DailyDecomposition.state();
    const learner = window.DailyDecomposition.profile();
    const dailyTask = daily.completedToday ? window.DailyDecomposition.task(daily.todayDay) :
      daily.day <= daily.total ? window.DailyDecomposition.task(daily.day) : null;
    const dailyStatus = !daily.started ? '待开始' : daily.complete ? '14 天完成' : daily.completedToday ? (daily.todayAdvanced ? '今日已达标' : '当前主题待补强') :
      daily.active && daily.active.submissionId && !daily.active.analysis ? '等待评估' :
        daily.active && daily.active.analysis && daily.active.analysis.mode !== 'model' ? '需要重试评估' : '今日待练';
    const tracks = [];
    window.PRACTICES.forEach(function (p) { if (tracks.indexOf(p.track) < 0) tracks.push(p.track); });
    let html = '<div class="page"><h1>实战练习</h1>' +
      '<p class="lead">先看概念和不同情境的案例，再按四个问题拆解自己的题；独立写完后才看在线分析、改进稿与参考拆解。</p>' +
      '<section class="daily-decomp-card"><div class="daily-decomp-card-copy"><span class="tag blue">14 天循序训练</span>' +
      '<h2>每日需求拆解练习</h2><p>每天训练一个拆解主题；模型按你的答案调整复习题型、难度和主线推进。未达标的重点会更早复测。</p>' +
      '<div class="daily-decomp-stats"><span><b>' + daily.completed + '/' + daily.total + '</b> 天完成</span><span><b>' + daily.streak + '</b> 天连续</span>' +
      '<span>' + esc(dailyStatus) + (dailyTask ? ' · ' + esc(dailyTask.focus) : '') + '</span>' +
      (daily.started ? '<span>个性化节奏：' + esc(learner.pace) + ' · 难度 ' + learner.level + '/3</span>' +
        (daily.dueReviewCount ? '<span class="daily-review-due-count">待复习 ' + daily.dueReviewCount + ' 项</span>' : '') : '') + '</div></div>' +
      '<button class="btn primary" data-route="daily-decomposition">' + (!daily.started ? '查看训练计划 →' : daily.completedToday ? '查看今日结果 →' : daily.complete ? '查看训练进度 →' : daily.active ? '继续今日训练 →' : '开始今日训练 →') + '</button>' +
      '<div class="daily-decomp-progress"><i style="width:' + Math.round(daily.completed / daily.total * 100) + '%"></i></div></section>' +
      '<div class="practice-overview"><div><b>' + pg.done + ' / ' + pg.total + '</b><span>已完成</span></div>' +
      '<div class="practice-overview-bar"><i style="width:' + pg.pct + '%"></i></div>' +
      '<button class="btn sm" data-route="interview">去做面试测评 →</button></div>';

    tracks.forEach(function (track) {
      html += '<h2 class="practice-track-title">' + esc(track) + '</h2><div class="practice-list">';
      window.PRACTICES.filter(function (p) { return p.track === track; }).forEach(function (p) {
        const st = practiceStatus(p.id);
        html += '<div class="practice-row" data-goto="practice/' + p.id + '">' +
          '<div class="practice-row-main"><div class="practice-row-title">' + esc(p.title) +
          ' <span class="tag ' + st.cls + '">' + st.label + '</span></div>' +
          '<div class="practice-row-desc">' + esc(p.scenario) + '</div>' +
          '<div class="tiny">' + esc(p.source) + '</div></div>' +
          '<div class="practice-row-meta"><b>' + p.min + '</b><span>分钟</span></div><span class="practice-arrow">›</span></div>';
      });
      html += '</div>';
    });
    return html + '</div>';
  }

  function viewDailyDecomposition() {
    const plan = window.DailyDecomposition.state();
    const learner = window.DailyDecomposition.profile();
    const optionalRun = plan.started ? window.DailyDecomposition.optionalRun() : null;
    const modelReady = practiceModelReady();
    if (plan.started && (optionalPracticeFocus === true || (optionalPracticeFocus === null && !!optionalRun))) {
      return '<div class="page daily-decomp-page optional-focus-page"><div class="practice-head"><div><span class="tag blue">自主变式加练</span>' +
        '<h1>专注这一题</h1></div><button class="btn sm ghost" data-daily-optional-exit="1">返回训练计划</button></div>' +
        dailyOptionalPracticeHTML(optionalRun, optionalPracticeSkill || learner.weakestKey, modelReady) + '</div>';
    }
    const review = plan.started ? window.DailyDecomposition.dueReview() : null;
    const todayReview = plan.started ? window.DailyDecomposition.todayReview() : null;
    const dayNo = plan.completedToday ? plan.todayDay : plan.day;
    const task = dayNo <= plan.total ? window.DailyDecomposition.task(dayNo) : null;
    const rec = dayNo <= plan.total ? window.DailyDecomposition.record(dayNo, false) : null;
    const busy = !!(rec && rec.submissionId && dailyDecompositionInFlight.get('core:' + dayNo) === rec.submissionId);
    let html = '<div class="page daily-decomp-page"><div class="practice-head"><div><span class="tag purple">每日训练计划</span>' +
      '<h1>需求拆解训练</h1><p class="lead">共 14 个递进主题，一天一个主线练习。模型逐项分析后，关键项达标才推进主线；未达标会留在当前主题，并按薄弱能力安排变式复习。</p></div>' +
      '<button class="btn sm ghost" data-route="practice">返回实战练习</button></div>' +
      '<div class="daily-decomp-progress-head"><b>' + plan.completed + ' / ' + plan.total + ' 天完成</b><span>连续训练 ' + plan.streak + ' 天</span></div>' +
      '<div class="daily-decomp-progress"><i style="width:' + Math.round(plan.completed / plan.total * 100) + '%"></i></div>' +
      (plan.started ? '<section class="adaptive-profile-card"><div><span class="tag ' + (learner.level === 1 ? 'orange' : learner.level === 3 ? 'green' : 'blue') + '">当前节奏 · ' + esc(learner.pace) + '</span>' +
        '<b>难度 ' + learner.level + ' / 3</b></div><p>' + (learner.weakest ? '近期优先补强：' + esc(learner.weakest) + '。' : '正在建立你的能力基线；完成几次评估后会按表现调整难度。') +
        '薄弱项会在 1 天、3 天、7 天后用不同题型和新场景复测。</p></section>' : '');

    if (review) html += dailyReviewSection(review, modelReady);
    else if (todayReview) html += dailyCompletedReviewSection(todayReview, modelReady);

    if (!plan.started) {
      html += '<section class="daily-decomp-intro"><h2>这套训练怎么进行</h2><p>每天练一个拆解动作：从用户和问题出发，逐步补齐范围、流程、AI 边界、异常、验收和指标。每题先独立拆解，提交后再看逐项反馈和修改稿；关键项没达标时，主线会停在当前主题。</p>' +
        '<div class="daily-decomp-example"><b>先看一个小例子</b><p><strong>原话：</strong>“帮我自动写会议纪要。”</p><p><strong>拆解：</strong>谁在会后整理信息？要完成的是回顾结论还是分派行动项？哪些字段必须有原文依据？没有负责人时标记待确认，不猜人名。</p></div>' +
        '<ul><li>四个拆解问题会引导你先写思路，不要求一次写完美。</li><li>每次只解锁当前一题；漏掉的训练会保留，不会丢失。</li><li>点评需要启用 DeepSeek 或其他在线模型；草稿在当前浏览器自动保存。</li></ul>' +
        '<button class="btn primary" data-daily-start="1">开始第 1 天 · 约 10 分钟</button></section>';
    } else if (plan.complete && !task) {
      html += '<section class="daily-decomp-finish"><h2>14 个主题已达标</h2><p>主线训练已完成。系统仍会根据最近表现安排薄弱能力的间隔复测；页面仅保留整体进度和待复习数量。</p></section>';
    } else if (review && task && !plan.completedToday) {
      html += '<section class="daily-decomp-review-gate"><b>先完成上方的薄弱项复测</b><p>这是根据上次作答安排的短复习。完成评估后，今天的主线练习会继续；如果模型请求失败，可以重试，不会丢失答案。</p></section>';
    } else if (plan.completedToday && task && rec) {
      const verdictText = busy ? '修改稿正在评估' : !rec.analysis ? '评估尚未完成' : rec.analysis.verdict === 'pass' ? '本题达到量表要求' :
        rec.analysis.verdict === 'partial' ? (plan.todayAdvanced ? '已达到当前主题推进门槛，仍有薄弱项待复习' : '方向部分正确，但量表得分未达到当前主题推进门槛') : '评估发现关键项尚未达标';
      html += '<section class="daily-decomp-today-done"><span class="tag ' + (plan.todayAdvanced ? 'green' : 'orange') + '">' +
        (plan.todayAdvanced ? '今日主题已达标' : '当前主题需要补强') + '</span><h2>第 ' + dayNo + ' 天 · ' + esc(task.title) + '</h2>' +
        '<p>' + esc(verdictText) + '。' + (plan.complete ? '14 个主题均已完成。' : plan.todayAdvanced ? '明天继续第 ' + (dayNo + 1) + ' 天。' : '主线会保留在当前主题，下一次用不同题型复测后再推进。') + '你也可以按反馈重写这一题。</p>' +
        (busy ? '<div class="practice-analysis-pending" role="status" aria-live="polite" aria-busy="true">正在分析你修改后的方案…</div>' :
          rec.analysis ? dailyDecompositionAnalysisHTML(rec.analysis, dayNo) : rec.submissionId ? '<div class="practice-analysis-pending">这次评估尚未完成，原答案已保留。 ' +
            (modelReady ? '<button class="btn sm" data-daily-retry="' + dayNo + '">重新请求在线评估</button>' : '<button class="btn sm" data-route="settings">检查模型配置</button>') + '</div>' : '') +
        dailyRevisionEditor(rec, dayNo, modelReady, busy) + '</section>';
    } else if (task) {
      const fields = rec && Array.isArray(rec.fields) ? rec.fields : ['', '', '', ''];
      const analysis = rec && rec.analysis;
      html += '<section class="daily-decomp-task"><div class="daily-decomp-task-head"><span class="tag orange">第 ' + dayNo + ' 天 / ' + plan.total + '</span><span class="tiny">约 10–15 分钟</span></div>' +
      '<h2>' + esc(task.title) + '</h2><div class="daily-decomp-focus"><b>今天练什么 · ' + esc(task.focus) + '</b><p>' + esc(task.meaning) + '</p></div>' +
        '<div class="adaptive-level-hint"><b>按你当前水平 · ' + esc(learner.pace) + '</b><p>' + esc(learner.level === 1 ? '先把四个提示逐条写清；遇到未知就标出来，不用急着写完整 PRD。' :
          learner.level === 3 ? '你近期表现稳定，额外补一个反例、方案取舍和升级条件。' : '每个判断都写出依据、执行条件和可观察结果。') + '</p></div>' +
        '<div class="case-block"><b>练习场景</b><p>' + esc(task.scenario) + '</p></div><p class="daily-decomp-task-prompt">' + esc(task.task) + '</p>' +
        '<div class="daily-decomp-steps">' + task.fields.map(function (field, index) {
          return '<div class="practice-breakdown-step"><div class="practice-breakdown-title"><span>' + (index + 1) + '</span><b>' + esc(field[0]) + '</b></div>' +
            '<label for="dailyDecompField' + index + '">' + esc(field[1]) + '</label>' +
            '<textarea id="dailyDecompField' + index + '" data-daily-field="' + index + '" rows="3" maxlength="1200" placeholder="先写下你当前的判断和依据。">' + esc(fields[index] || '') + '</textarea></div>';
        }).join('') + '</div>' +
        '<p class="tiny daily-decomp-save-status" id="dailyDecompSaveStatus" role="status" aria-live="polite">拆解草稿会自动保存在当前浏览器。</p>' +
        (!modelReady ? '<div class="practice-model-setup" role="note">在线评估需要先启用并保存模型。草稿会保留。<button class="btn sm" data-route="settings">去设置 →</button></div>' : '') +
        '<div class="daily-decomp-submit-row"><span class="tiny">提交后，答案会发送给你配置的模型供应商进行逐项点评。</span>' +
        '<button class="btn primary" data-daily-submit="' + dayNo + '"' + (!modelReady || busy ? ' disabled' : '') + '>提交并分析 →</button></div></section>';
      if (busy) html += '<div class="practice-analysis-pending" role="status" aria-live="polite" aria-busy="true">正在按今天的拆解量表检查你的答案…</div>';
      else if (analysis) html += dailyDecompositionAnalysisHTML(analysis, dayNo);
      else if (rec && rec.submissionId) html += '<div class="practice-analysis-pending">本次在线评估尚未完成。答案已保留。 ' +
        (modelReady ? '<button class="btn sm" data-daily-retry="' + dayNo + '">重新请求在线评估</button>' : '<button class="btn sm" data-route="settings">检查模型配置</button>') + '</div>';
    }

    if (plan.started && (plan.completedToday || plan.complete || optionalRun))
      html += dailyOptionalPracticeHTML(optionalRun, optionalPracticeSkill || learner.weakestKey, modelReady);
    const reviewHistory = window.DailyDecomposition.reviewHistory();
    html += '<div class="adaptive-summary-row"><span>主线达标 <b>' + plan.completed + '/' + plan.total + '</b></span>' +
      '<span>累计复测与加练 <b>' + reviewHistory.length + '</b> 次</span><span>待复习 <b>' + plan.scheduledReviewCount + '</b> 项</span>' +
      '<span>当前节奏 <b>' + esc(learner.pace) + '</b></span></div>';
    return html + '</div>';
  }

  function dailyRevisionEditor(rec, dayNo, modelReady, busy) {
    if (!rec || !rec.analysis || rec.analysis.mode !== 'model' || rec.analysis.verdict === 'pass') return '';
    return '<details class="daily-decomp-revision"><summary>按反馈修改后，再练一遍</summary><p class="tiny">修改稿是起点，不会覆盖原作答。核对每个事实和条件后再提交。</p>' +
      '<textarea id="dailyRevisionAnswer" rows="9" maxlength="6000">' + esc(rec.analysis.revisedAnswer || rec.submittedAnswer || '') + '</textarea>' +
      '<button class="btn primary" data-daily-resubmit="' + dayNo + '"' + (!modelReady || busy ? ' disabled' : '') + '>重新分析修改稿</button></details>';
  }

  function dailyReviewSection(review, modelReady, optional) {
    const task = review.task, rec = review.record, id = review.id;
    const busy = !!(rec.submissionId && dailyDecompositionInFlight.get('review:' + id) === rec.submissionId);
    let html = '<section class="adaptive-review-card" data-review-run="' + escAttr(id) + '"><div class="adaptive-review-head"><div><span class="tag ' + (optional ? 'blue' : 'orange') + '">' +
      (optional ? '自主变式加练' : '到期复习 · 换题型') + '</span>' +
      '<h2>' + esc(task.title) + '</h2></div><span class="tag blue">' + esc(task.levelLabel) + '</span></div>' +
      '<p class="adaptive-review-reason">' + (optional ? '你选择了「' + esc(task.focus) + '」；这是一道不同场景的变式题。' :
        '根据你之前「' + esc(review.queue.lastCriterion || task.focus) + '」的评估安排，换一个问题和题型检查是否能迁移。') + '</p>' +
      '<div class="adaptive-review-meta"><span>主题：' + esc(task.focus) + '</span><span>形式：' + esc(task.format) + '</span><span>复测难度：' + task.level + '/3</span></div>' +
      '<div class="daily-decomp-focus"><b>复习目标</b><p>' + esc(task.meaning) + '</p></div>' +
      '<div class="case-block"><b>新场景</b><p>' + esc(task.scenario) + '</p></div><p class="daily-decomp-task-prompt">' + esc(task.task) + '</p>';
    if (rec.analysis && rec.analysis.mode !== 'model') {
      html += '<div class="practice-analysis-pending">本地提示不能判断掌握情况。 ' +
        (modelReady ? '<button class="btn sm" data-daily-review-retry="' + escAttr(id) + '">重新请求在线评估</button>' : '<button class="btn sm" data-route="settings">检查模型配置</button>') + '</div>';
    } else if (rec.submissionId && !rec.analysis && !busy) {
      html += '<div class="practice-analysis-pending">这次复习评估尚未完成，草稿已保留。 ' +
        (modelReady ? '<button class="btn sm" data-daily-review-retry="' + escAttr(id) + '">重新请求在线评估</button>' : '<button class="btn sm" data-route="settings">检查模型配置</button>') + '</div>';
    }
    if (!rec.analysis || rec.analysis.mode !== 'model') {
      html += '<div class="daily-decomp-steps" data-daily-review-id="' + escAttr(id) + '">' + task.fields.map(function (field, index) {
        return '<div class="practice-breakdown-step"><div class="practice-breakdown-title"><span>' + (index + 1) + '</span><b>' + esc(field[0]) + '</b></div>' +
          '<label for="dailyReviewField' + escAttr(id) + index + '">' + esc(field[1]) + '</label><textarea id="dailyReviewField' + escAttr(id) + index + '" data-daily-review-field="' + index + '" rows="2" maxlength="3000">' +
          esc((rec.fields || [])[index] || '') + '</textarea></div>';
      }).join('') + '</div><p class="tiny daily-review-save-status" role="status">答案会自动保存。</p>' +
        (!modelReady ? '<div class="practice-model-setup" role="note">在线评估需要先启用模型。<button class="btn sm" data-route="settings">去设置 →</button></div>' : '') +
        '<div class="daily-decomp-submit-row"><span class="tiny">约 3–5 分钟 · ' + (optional ? '自选题型加练' : '针对薄弱能力复测') + '</span>' +
        '<button class="btn primary" data-daily-review-submit="' + escAttr(id) + '"' + (!modelReady || busy ? ' disabled' : '') + '>' + (optional ? '提交加练' : '提交复测') + ' →</button></div>';
    }
    if (busy) html += '<div class="practice-analysis-pending" role="status" aria-live="polite" aria-busy="true">模型正在分析这道变式复习题…</div>';
    if (rec.analysis) html += dailyDecompositionAnalysisHTML(rec.analysis, task.title, { label: (optional ? '自主加练 · ' : '间隔复习 · ') + task.format, reviewId: id });
    if (optional && rec.analysis && rec.analysis.mode === 'model') html += dailyReviewRevisionEditor(rec, modelReady);
    return html + '</section>';
  }

  function dailyCompletedReviewSection(review, modelReady) {
    const task = review.task, id = review.id, passed = review.analysis && review.analysis.verdict === 'pass';
    const busy = !!(review.pending && dailyDecompositionInFlight.get('review:' + id) === review.submissionId);
    const nextAt = review.queue && review.queue.status === 'active' && review.queue.dueAt
      ? new Date(review.queue.dueAt).toLocaleDateString('zh-CN') : '';
    return '<section class="adaptive-review-card adaptive-review-complete" data-review-run="' + escAttr(id) + '"><span class="tag green">' + (busy ? '正在评估修改稿' : '今日间隔复习已记录') + '</span><h2>' + esc(task.title) + '</h2>' +
      '<p>' + (busy ? '模型正在检查你修改后的答案。' : !review.analysis ? '这次评估尚未完成，草稿已保留。' : passed ? '本次达标。' + (nextAt ? '下次复测安排在 ' + nextAt + '。' : '这一能力已通过三次间隔复测。') :
        '仍有薄弱项，系统会缩短复测间隔' + (nextAt ? '，下一次安排在 ' + nextAt + '。' : '。')) + '</p>' +
      (busy ? '<div class="practice-analysis-pending" role="status" aria-live="polite" aria-busy="true">正在分析…</div>' :
        review.analysis ? dailyDecompositionAnalysisHTML(review.analysis, task.title, { label: '间隔复习 · ' + task.format, reviewId: id }) :
          review.submissionId ? '<div class="practice-analysis-pending">' + (modelReady ? '<button class="btn sm" data-daily-review-retry="' + escAttr(id) + '">重新请求在线评估</button>' : '<button class="btn sm" data-route="settings">检查模型配置</button>') + '</div>' : '') +
      dailyReviewRevisionEditor(review, modelReady) + '</section>';
  }

  function dailyOptionalPracticeHTML(run, selectedSkill, modelReady) {
    let html = run ? '<section class="optional-practice optional-practice-active">' :
      '<section class="optional-practice"><div class="optional-practice-head"><div><span class="tag blue">自己选择 · 随时加练</span><h2>换个思路，再练一题</h2></div></div>' +
      '<p>选一个能力和题型，系统会换场景出题。长需求也可以分四格作答；每次都会单独评分并给出修改思路。加练不会占用当天的主线题。</p>';
    if (run) {
      const format = window.DailyDecomposition.optionalFormats(run.skill).find(function (item) { return item.name === run.task.format; });
      const formatIndex = format ? format.index : 0;
      html += dailyReviewSection({ task: run.task, record: run, id: run.id,
        queue: { lastCriterion: run.task.focus } }, modelReady, true) +
        '<div class="optional-practice-actions"><button class="btn" data-daily-optional-next="' + escAttr(run.skill + ':' + formatIndex) + '">再来一道同类变式题 →</button>' +
        '<button class="btn ghost" data-daily-optional-reset="1">改选能力或题型</button></div>';
    } else {
      const skill = window.DailyDecomposition.skills.find(function (item) { return item.key === selectedSkill; }) ? selectedSkill : 'framing';
      html += '<p class="tiny">当前建议先练：' + esc(window.DailyDecomposition.skills.find(function (item) { return item.key === skill; }).label) + '。也可以自由选择。</p>' +
        '<div class="optional-practice-skills">' + window.DailyDecomposition.skills.map(function (item) {
          return '<button type="button" class="chip' + (item.key === skill ? ' active' : '') + '" data-daily-optional-skill="' + escAttr(item.key) + '">' + esc(item.label) + '</button>';
        }).join('') + '</div><div class="optional-practice-formats"><b>选题型</b>' +
        window.DailyDecomposition.optionalFormats(skill).map(function (item) {
          return '<button type="button" class="btn" data-daily-optional-start="' + escAttr(skill + ':' + item.index) + '">' + esc(item.name) + ' →</button>';
        }).join('') + '</div>';
    }
    return html + '</section>';
  }

  function dailyReviewRevisionEditor(review, modelReady) {
    if (!review.analysis || review.analysis.mode !== 'model' || review.analysis.verdict === 'pass') return '';
    return '<details class="daily-decomp-revision"><summary>按反馈修改，再巩固一次</summary><textarea class="daily-review-revision-answer" rows="8" maxlength="12000">' +
      esc(review.analysis.revisedAnswer || review.submittedAnswer || '') + '</textarea><button class="btn primary" data-daily-review-resubmit="' + escAttr(review.id) + '"' +
      (!modelReady ? ' disabled' : '') + '>重新分析复习答案</button></details>';
  }

  function dailyRubricScore(analysis) {
    if (!analysis || !Array.isArray(analysis.criteria) || !analysis.criteria.length) return null;
    const total = analysis.criteria.reduce(function (sum, row) {
      return sum + (row.status === 'met' ? 1 : row.status === 'partial' ? 0.5 : 0);
    }, 0);
    return Math.round(total / analysis.criteria.length * 100);
  }

  function dailyDecompositionAnalysisHTML(analysis, dayNo, options) {
    if (!analysis) return '';
    options = options || {};
    if (analysis.mode !== 'model' || !analysis.criteria) {
      return '<section class="practice-analysis"><div class="practice-analysis-head"><div><span class="tag orange">本地结构提示 · 未判断正确性</span><h2>这次尚未得到在线评估</h2></div>' +
        (practiceModelReady() ? (options.reviewId ? '<button class="btn sm" data-daily-review-retry="' + escAttr(options.reviewId) + '">重新请求在线评估</button>' : '<button class="btn sm" data-daily-retry="' + dayNo + '">重新请求在线评估</button>') : '<button class="btn sm" data-route="settings">检查模型配置</button>') +
        '</div><p class="practice-analysis-summary">' + esc(analysis.summary || '') + '</p>' + (analysis.notice ? '<p class="practice-analysis-notice">' + esc(analysis.notice) + '</p>' : '') + '</section>';
    }
    const verdict = { pass: ['符合要求', 'green'], partial: ['方向基本正确，需补强', 'orange'], revise: ['还需要修改', 'red'], unverified: ['证据不足，暂不能确认', 'orange'] }[analysis.verdict] || ['已完成评估', 'blue'];
    const status = { met: ['已达到', 'green'], partial: ['部分达到', 'orange'], missing: ['未达到', 'red'], uncertain: ['待核实', 'orange'] };
    const rubricScore = dailyRubricScore(analysis);
    return '<section class="practice-analysis daily-decomp-analysis"><div class="practice-analysis-head"><div><span class="tag ' + verdict[1] + '">在线模型建议 · ' + verdict[0] + '</span>' +
      '<h2>按训练目标逐项看</h2></div><div class="daily-analysis-score"><b>' + rubricScore + '<small>/100</small></b><span>量表得分<br><small>' + esc(options.label || ('第 ' + dayNo + ' 天')) + '</small></span></div></div>' +
      '<p class="practice-analysis-summary">' + esc(analysis.summary) + '</p><p class="tiny daily-score-method">按四项等权折算：达标 1 分、部分达到 0.5 分、未达到或待核实 0 分。</p>' +
      '<div class="practice-criteria">' + analysis.criteria.map(function (row) {
        const label = status[row.status] || status.uncertain;
        return '<article class="practice-criterion"><div class="practice-criterion-head"><b>' + esc(row.criterion) + '</b><span class="tag ' + label[1] + '">' + label[0] + '</span></div>' +
          (row.quote ? '<blockquote>你写的是：“' + esc(row.quote) + '”</blockquote>' : '') + '<p><strong>具体原因：</strong>' + esc(row.why) + '</p>' +
          (row.status !== 'met' ? '<p class="practice-revision"><strong>可以这样补：</strong>' + esc(row.revision) + '</p>' : '') + '</article>';
      }).join('') + '</div><div class="practice-next-step"><b>下一步最值得改</b><p>' + esc(analysis.nextStep) + '</p></div>' +
      '<details class="practice-rewrite"><summary>查看 AI 改写示例</summary><p class="tiny">示例仅供对照；实际事实、数据和权限仍需你核实。</p><div class="practice-rewrite-text">' + esc(analysis.revisedAnswer) + '</div></details>' +
      '<p class="tiny practice-privacy">训练记录保存在当前浏览器。评分是针对当前题目量表的建议，不等同于真实项目评审结论。</p></section>';
  }

  function practiceModelReady() {
    const cfg = window.LLM.getCfg();
    return !!(cfg.enabled && cfg.apiKey && cfg.baseUrl && cfg.model);
  }

  function practiceBreakdownNotes(box) {
    const practice = box && window.Lab.exercise(box.dataset.practiceBreakdownId);
    const notes = new Array(practice && practice.rubric ? practice.rubric.length : 4).fill('');
    Array.from(box.querySelectorAll('[data-practice-breakdown-index]')).forEach(function (input) {
      const index = Number(input.dataset.practiceBreakdownIndex);
      if (Number.isInteger(index) && index >= 0 && index < notes.length) notes[index] = input.value;
    });
    return notes;
  }

  function viewPracticeDetail(id) {
    const p = window.Lab.exercise(id);
    if (!p) return '<div class="page"><div class="empty">找不到这个练习<br><br><button class="btn" data-route="practice">返回练习列表</button></div></div>';
    const r = window.Lab.practiceRec(id);
    const phase = window.Lab.practicePhase(id);
    const guide = window.PracticeCoach.guide(p);
    const phases = ['learn', 'breakdown', 'write', 'review'];
    const phaseIndex = phases.indexOf(phase);
    let html = '<div class="page practice-page"><div class="practice-head">' +
      '<div><h1>' + esc(p.title) + '</h1><p class="lead">' + esc(p.source) + ' · 约 ' + p.min + ' 分钟</p></div>' +
      '<button class="btn sm ghost" data-route="practice">返回练习列表</button></div>' +
      '<nav class="practice-steps" aria-label="练习步骤">' + ['先理解', '自己拆解', '独立写', '看分析'].map(function (label, index) {
        return '<span class="' + (index === phaseIndex ? 'active' : index < phaseIndex ? 'done' : '') + '"' +
          (index === phaseIndex ? ' aria-current="step"' : '') + '>' + (index + 1) + ' · ' + label + '</span>';
      }).join('') + '</nav>';

    const examples = window.PracticeCoach.examples(id);
    if (phase === 'learn') {
      const concepts = p.related.map(T).filter(Boolean).slice(0, 3);
      const focusRows = r.focusCriteria.map(function (criterion) {
        const index = p.rubric.indexOf(criterion);
        const row = r.analysis && Array.isArray(r.analysis.criteria)
          ? r.analysis.criteria.find(function (item) { return item.criterion === criterion; }) : null;
        return index >= 0 ? { criterion: criterion, step: guide.steps[index], row: row } : null;
      }).filter(Boolean);
      const focusLesson = focusRows.length ? '<section class="practice-focus-lesson"><h2>先把薄弱点讲清楚</h2>' +
        '<p class="muted small">这是你上次没掌握的部分。先看原因和示范，再用新场景自己拆，不用背原答案。</p>' +
        focusRows.map(function (item, focusIndex) {
          return '<article class="practice-focus-lesson-item"><h3>' + esc(item.criterion) + '</h3>' +
            (item.row && item.row.quote ? '<blockquote>上次你写的是：“' + esc(item.row.quote) + '”</blockquote>' : '') +
            '<p><b>为什么会卡在这里：</b>' + esc(item.row ? item.row.why : '这一步需要把判断依据写具体，不能只写结论。') + '</p>' +
            '<p><b>先学这个拆法：</b>' + esc(item.step.prompt) + '</p>' +
            '<p><b>检查方向：</b>' + esc(item.step.hint) + '</p>' +
            (item.row && item.row.revision ? '<details><summary>看一个修改示范</summary><p>' + esc(item.row.revision) + '</p></details>' : '') +
            '</article>';
        }).join('') +
        '<div class="practice-focus-method"><b>写的时候按这四步想</b><ol><li>圈出题目里的对象、场景和要交付的结果。</li><li>找出这条薄弱点要求你判断或补充的条件。</li><li>写清谁根据什么信息采取什么动作。</li><li>补上信息不足、出错时怎么办，以及怎样验收。</li></ol></div></section>' : '';
      html += '<section class="practice-learn"><div class="practice-concept-intro"><span class="tag blue">这题在训练什么</span>' +
        '<p>' + esc(guide.meaning) + '</p><p class="tiny">先抓住下面的知识点；不需要背定义，试着说出它在本题里解决什么问题。</p>' +
        '<div class="practice-concept-list">' + concepts.map(function (term) {
          return '<div><b>' + esc(term.name) + '</b><p>' + esc(term.one) + '</p>' +
            '<button type="button" class="btn sm ghost" data-goto="term:' + escAttr(term.id) + '">展开理解 →</button></div>';
        }).join('') + '</div></div>' + focusLesson +
        '<h2>先看一个做法</h2><p class="muted small">看它如何从场景走到判断，再用同样方法处理你的题目。案例与题目不同，不会提前显示答案。</p>' +
        examples.slice(0, 1).map(function (x, i) { return '<article class="practice-example"><div class="practice-example-index">案例 0' + (i + 1) + '</div>' +
          '<h3>' + esc(x.title) + '</h3><p class="practice-example-scene">' + esc(x.scene) + '</p>' +
          '<div class="practice-example-worked"><b>怎么想、怎么做</b><p>' + esc(x.worked) + '</p></div>' +
          '<p class="practice-example-takeaway">记住：' + esc(x.lesson) + '</p></article>'; }).join('') +
        (examples[1] ? '<details class="practice-extra-example"><summary>再看一个反例（可选）</summary><article class="practice-example"><h3>' + esc(examples[1].title) + '</h3><p class="practice-example-scene">' + esc(examples[1].scene) + '</p><div class="practice-example-worked"><b>为什么要这样改</b><p>' + esc(examples[1].worked) + '</p></div><p class="practice-example-takeaway">记住：' + esc(examples[1].lesson) + '</p></article></details>' : '') +
        '<button type="button" class="btn primary practice-main-action" data-practice-begin="' + escAttr(id) + '">' +
          (focusRows.length ? '按刚学的拆法，开始补练 →' : '看完案例，先拆解自己的题 →') + '</button></section>';
      return html + '</div>';
    }

    if (phase === 'breakdown') {
      const notes = Array.isArray(r.breakdown) ? r.breakdown : [];
      const stepIndices = guide.steps.map(function (_, index) { return index; }).filter(function (index) {
        return !r.focusCriteria.length || r.focusCriteria.indexOf(p.rubric[index]) >= 0;
      });
      const activeStep = stepIndices.findIndex(function (index) { return !String(notes[index] || '').trim(); });
      html += '<section class="practice-breakdown" data-practice-breakdown-id="' + escAttr(id) + '">' +
        '<div class="case-block"><b>现在轮到你 · 场景</b><p>' + esc(p.scenario) + '</p></div>' +
        '<h2>' + (r.focusCriteria.length ? '只拆上次卡住的部分' : '一次只想一个问题') + '</h2><p class="muted small">每步写一两句。' +
        (r.focusCriteria.length ? '先针对薄弱项练习，写完会把你的笔记整理成可编辑初稿。' : '完成后会把你的笔记整理成可编辑初稿。') +
        '提示会指出检查方向，不会替你写本题答案。</p>' +
        stepIndices.map(function (index, displayIndex) {
          const step = guide.steps[index];
          return '<details class="practice-breakdown-step"' + (displayIndex === activeStep ? ' open' : '') + '><summary class="practice-breakdown-title"><span>' + (displayIndex + 1) + '</span><b>' + esc(step.title) + '</b></summary>' +
            '<label for="practiceBreakdown' + index + '">' + esc(step.prompt) + '</label>' +
            '<textarea id="practiceBreakdown' + index + '" data-practice-breakdown-index="' + index + '" aria-describedby="practiceBreakdownHint' + index + '" rows="3" maxlength="500" placeholder="用自己的话写一两句，暂时不用完美。">' + esc(notes[index] || '') + '</textarea>' +
            '<p class="tiny" id="practiceBreakdownHint' + index + '">检查方向：' + esc(step.hint) + '</p>' +
            '<button type="button" class="btn sm practice-step-next" data-practice-step-next="' + displayIndex + '">' + (displayIndex + 1 === stepIndices.length ? '完成拆解，开始写 →' : '继续下一小步 →') + '</button></details>';
        }).join('') +
        '<div class="practice-breakdown-actions"><span class="tiny" id="practiceBreakdownSaveStatus" role="status" aria-live="polite">拆解笔记会自动保存在当前浏览器。</span>' +
        '<button type="button" class="btn sm ghost" data-practice-direct="' + escAttr(id) + '">先跳过，直接写</button>' +
        '<button type="button" class="btn primary" data-practice-continue="' + escAttr(id) + '">带着拆解进入写作 →</button></div></section>';
      return html + '</div>';
    }

    if (phase === 'write') {
      const modelReady = practiceModelReady();
      html += '<details class="practice-example-review"><summary>回看拆解问题和案例</summary>' +
        guide.steps.map(function (step, i) { return '<p><b>' + esc(step.title) + '</b> · ' + esc(step.prompt) +
          (r.breakdown && r.breakdown[i] ? '<br>你的思路：' + esc(r.breakdown[i]) : '') + '</p>'; }).join('') +
        examples.map(function (x) { return '<p><b>' + esc(x.title) + '</b> · ' + esc(x.lesson) + '</p>'; }).join('') + '</details>' +
        '<div class="case-block"><b>现在轮到你 · 场景</b><p>' + esc(p.scenario) + '</p></div>' +
        '<div class="practice-task"><h2>你的任务</h2><p>' + esc(p.task) + '</p></div>' +
      '<label class="practice-label" for="practiceAnswer">写下你的方案</label>' +
        '<textarea id="practiceAnswer" class="practice-answer" maxlength="6000" placeholder="先写你的判断依据、具体做法和失败时怎么办。提交前不会显示参考拆解。">' + esc(r.answer || '') + '</textarea>' +
        '<div class="practice-save-row"><span class="tiny">草稿保存在当前浏览器；至少写 40 字才能提交。</span>' +
        '<div><button class="btn" data-practice-save="' + escAttr(id) + '">保存草稿</button> ' +
        '<button class="btn primary" data-practice-submit="' + escAttr(id) + '"' + (modelReady ? '' : ' disabled') +
        '>提交并请在线模型评估 →</button></div></div>' +
        (modelReady ? '<p class="tiny practice-privacy">答案会发送给你在本站配置的模型供应商；提交后按四项量表判断是否达标、哪里有问题、下一版怎么改。</p>' :
          '<div class="practice-model-setup" role="note">需要先在「我的学习 → 设置与记忆」启用并保存在线模型，才能提交评估。草稿可先保存。 ' +
          '<button type="button" class="btn sm" data-route="settings">去配置模型 →</button></div>');
      return html + '</div>';
    }

    const answer = r.submittedAnswer || r.answer || '';
    html += '<div class="case-block"><b>练习场景</b><p>' + esc(p.scenario) + '</p></div>' +
      '<div class="practice-submitted"><div><h2>你提交的方案</h2><div class="practice-review-actions">' +
      '<button type="button" class="btn sm ghost" data-practice-rebreak="' + escAttr(id) + '">从拆解重新练</button>' +
      '<button type="button" class="btn sm" data-practice-revise="' + escAttr(id) + '">修改后重新提交</button></div></div>' +
      '<p>' + esc(answer) + '</p></div>';
    const analysis = r.analysis && r.analysis.submissionId === r.submissionId ? r.analysis :
      !r.phase && answer.length >= 20 ? window.PracticeCoach.localAnalysis(p, answer) : null;
    const busy = practiceAnalysisInFlight.get(id) === r.submissionId;
    if (busy && analysis) html += '<div class="practice-analysis-pending" role="status" aria-live="polite" aria-busy="true">正在重新请求在线模型逐项评估；下面保留的是上一次提示。</div>';
    if (analysis) html += practiceAnalysisHTML(analysis, id);
    else {
      html += '<div class="practice-analysis-pending" role="status" aria-live="polite" aria-busy="' + (busy ? 'true' : 'false') + '">' +
        (busy ? '在线模型正在按量表逐项检查你的答案，通常需要几十秒。' :
          r.phase && practiceModelReady() ? '这次在线评估尚未完成。可以重新请求，不会覆盖你的答案。' :
          '这份答案尚未完成在线评估；先到设置中启用并保存模型。') +
        (!busy && practiceModelReady() ? ' <button type="button" class="btn sm" data-practice-analyze="' + escAttr(id) + '">重新请求在线评估</button>' : '') +
        (!busy && !practiceModelReady() ? ' <button type="button" class="btn sm" data-route="settings">去配置模型 →</button>' : '') + '</div>';
    }
    html += aiHelpRow('practice-task', id, '', true);

    if (!analysis || (r.assessmentRequired && (analysis.mode !== 'model' || !analysis.verdict)))
      return html + '<p class="tiny practice-assessment-gate">参考拆解与后续自评将在在线模型完成逐项判断后显示；本地关键词提示不代表答案正确。</p></div>';
    if (analysis.mode === 'model' && Array.isArray(analysis.criteria)) {
      const weak = analysis.criteria.map(function (row, index) { return { row: row, step: guide.steps[index], term: T(p.related[index]) }; })
        .filter(function (item) { return item.row.status !== 'met'; });
      if (weak.length) html += '<section class="practice-focus-review"><h2>只补练这 ' + weak.length + ' 个薄弱点</h2>' +
        '<p class="muted small">先回答问题，再改完整方案；不用把整题从头背一遍。</p>' +
        weak.map(function (item) { return '<div><b>' + esc(item.row.criterion) + '</b><p>' + esc(item.step.prompt) + '</p>' +
          (item.term ? '<span class="tiny">关联知识：' + esc(item.term.name) + ' · ' + esc(item.term.one) + '</span>' : '') + '</div>'; }).join('') +
        '<button type="button" class="btn sm" data-practice-rebreak="' + escAttr(id) + '">按薄弱项重新拆解 →</button></section>';
    }
    html += '<h2>交付前检查</h2><div class="check-list">' + p.checkpoints.map(function (x) {
      return '<div><span>□</span>' + esc(x) + '</div>';
    }).join('') + '</div>' +
      '<h2>关键判断</h2><div class="practice-decision" data-id="' + p.id + '"><div class="practice-question">' + esc(p.decision.q) + '</div>';

    const order = Array.isArray(r.choiceOrder) && r.choiceOrder.length === p.decision.options.length &&
      new Set(r.choiceOrder).size === p.decision.options.length && r.choiceOrder.every(function (i) {
        return Number.isInteger(i) && i >= 0 && i < p.decision.options.length;
      }) ? r.choiceOrder : p.decision.options.map(function (_, i) { return i; });
    order.forEach(function (i, displayIndex) {
      const o = p.decision.options[i];
      let cls = '';
      if (r.decision != null) {
        if (i === p.decision.a) cls = ' correct';
        else if (i === r.decision) cls = ' wrong';
      }
      html += '<button class="practice-option' + cls + '" data-practice-choice="' + i + '" data-practice-id="' + p.id + '"' +
        (r.decision != null ? ' disabled' : '') + '><span>' + 'ABCDE'[displayIndex] + '</span>' + esc(o) + '</button>';
    });
    if (r.decision != null) html += answerExplanationHTML({ correct: r.correct,
      selectedOptionText: p.decision.options[r.decision], correctOptionText: p.decision.options[p.decision.a],
      explanation: p.decision.why,
      selectedReason: (p.decision.reasons || {})[r.decision] || '',
      optionReviews: p.decision.options.map(function (option, i) { return { id: String(i), text: option, correct: i === p.decision.a,
        selected: i === r.decision, reason: i === p.decision.a ? p.decision.why : (p.decision.reasons || {})[i] || p.decision.why }; }),
      teaching: { name: p.title, summary: p.decision.why, steps: p.reference,
        scenario: p.scenario, application: '验收时逐项检查：' + p.checkpoints.join('；'), memory: p.decision.why } }) +
      aiHelpRow('practice-decision', id, '', true, r.decision);
    html += '</div><details class="reference-answer"><summary>查看参考拆解</summary><div>' +
      p.reference.map(function (x) { return '<p>· ' + esc(x) + '</p>'; }).join('') + '</div></details>' +
      '<h2>完成后自评</h2><p class="muted small">不是给内容打分，而是判断你能否独立完成同类任务。</p>' +
      '<div class="self-rating">' + [
        ['0', '还不会', '离开参考答案无法开始'],
        ['1', '能跟做', '看着检查表可以完成'],
        ['2', '能独立做', '能自己产出可用方案'],
        ['3', '能解释取舍', '能说明为什么这样设计']
      ].map(function (x) {
        return '<button data-practice-rate="' + x[0] + '" data-practice-id="' + p.id + '" class="rating-btn' +
          (Number(r.rating) === Number(x[0]) ? ' active' : '') + '"><b>' + x[1] + '</b><span>' + x[2] + '</span></button>';
      }).join('') + '</div>' +
      '<div class="related-practice"><span class="tiny">相关知识：</span>' + p.related.map(function (id) {
        const t = T(id); return t ? '<button class="chip" data-goto="term:' + id + '">' + esc(t.name) + '</button>' : '';
      }).join('') + '</div>';
    return html + '</div>';
  }

  function practiceAnalysisHTML(a, id) {
    if (a.mode === 'model' && a.verdict && Array.isArray(a.criteria)) {
      const verdicts = { pass: ['符合要求', 'green'], partial: ['方向基本正确，需补强', 'orange'],
        revise: ['当前方案不符合要求', 'red'], unverified: ['证据不足，暂不能确认', 'orange'] };
      const result = verdicts[a.verdict] || verdicts.unverified;
      const labels = { met: ['已达到', 'green'], partial: ['部分达到', 'orange'],
        missing: ['未达到', 'red'], uncertain: ['待核实', 'orange'] };
      const met = a.criteria.filter(function (row) { return row.status === 'met'; }).length;
      const score = dailyRubricScore(a);
      return '<section class="practice-analysis" aria-label="在线模型逐项评估结果"><div class="practice-analysis-head"><div>' +
        '<span class="tag ' + result[1] + '">在线模型建议判定 · ' + result[0] + '</span>' +
        '<h2>按任务要求逐项看你的方案</h2></div><div class="daily-analysis-score"><b>' + score + '<small>/100</small></b>' +
        '<span>本次量表得分<br><small>已达到 ' + met + '/' + a.criteria.length + ' 项</small></span></div></div>' +
        '<p class="practice-analysis-summary">' + esc(a.summary) + '</p><p class="tiny daily-score-method">四项等权：达到计 1，部分达到计 0.5，未达到或待核实计 0。</p>' +
        '<div class="practice-criteria">' + a.criteria.map(function (row) {
          const label = labels[row.status] || labels.uncertain;
          return '<article class="practice-criterion"><div class="practice-criterion-head"><b>' + esc(row.criterion) + '</b>' +
            '<span class="tag ' + label[1] + '">' + label[0] + '</span></div>' +
            (row.quote ? '<blockquote>你写的是：“' + esc(row.quote) + '”</blockquote>' : '') +
            '<p><strong>为什么这样判断：</strong>' + esc(row.why) + '</p>' +
            (row.status !== 'met' ? '<p class="practice-revision"><strong>下一版怎么改：</strong>' + esc(row.revision) + '</p>' : '') +
            '</article>';
        }).join('') + '</div><div class="practice-next-step"><b>下一版先改这一点</b><p>' + esc(a.nextStep) + '</p></div>' +
        (a.revisedAnswer ? '<details class="practice-rewrite"><summary>对照 AI 修改稿（提交后可看）</summary>' +
          '<p class="tiny">这是基于你原答案改写的示例，不会自动覆盖你的方案；请核对其中未证实的事实和数字。</p>' +
          '<div class="practice-rewrite-text">' + esc(a.revisedAnswer) + '</div>' +
          '<button type="button" class="btn sm" data-practice-use-rewrite="' + escAttr(id) + '">带入编辑器，我再改一版 →</button></details>' : '') +
        '<p class="tiny practice-privacy">这是基于题目材料和你提交的文字做出的量表判断；未经外部核验的数据或经历仍需你自行提供证据。</p></section>';
    }
    let html = '<section class="practice-analysis"><div class="practice-analysis-head"><div><span class="tag ' +
      'orange">' + (a.mode === 'model' ? '旧版模型点评' : '本地结构提示 · 未判断正确性') +
      '</span><h2>这些只是写作线索</h2></div>' +
      (practiceModelReady() && window.Lab.practiceRec(id).submissionId && !practiceAnalysisInFlight.has(id)
        ? '<button type="button" class="btn sm" data-practice-analyze="' + escAttr(id) + '">重新请求在线评估</button>' : '') +
      '</div><p class="practice-analysis-summary">' + esc(a.summary || '') + '</p>' +
      (a.notice ? '<p class="practice-analysis-notice">' + esc(a.notice) + '</p>' : '') +
      '<h3>找到的相关表述</h3>';
    html += a.strengths && a.strengths.length ? a.strengths.map(function (x) {
      return '<div class="practice-feedback-row positive"><blockquote>“' + esc(x.quote) + '”</blockquote><p>' + esc(x.why) + '</p></div>';
    }).join('') : '<p class="tiny">当前没有足够具体、能直接标记为优势的原文；先把一个判断写成可执行动作。</p>';
    html += '<h3>可能缺少的内容</h3>';
    html += a.gaps && a.gaps.length ? a.gaps.map(function (x) {
      return '<div class="practice-feedback-row gap"><b>' + esc(x.criterion) + '</b>' +
        (x.quote ? '<blockquote>你写的是：“' + esc(x.quote) + '”</blockquote>' : '') +
        '<p>' + esc(x.why) + '</p><p class="practice-revision"><strong>可以这样补：</strong>' + esc(x.revision) + '</p></div>';
    }).join('') : '<p class="tiny">没有明确遗漏项；请继续核对方案中的数字、权限和异常是否有真实依据。</p>';
    return html + '<div class="practice-next-step"><b>下一版先改什么</b><p>' + esc(a.nextStep || '') + '</p></div></section>';
  }

  function practiceFailureReason(error) {
    const message = String(error && error.message || '');
    if (error && error.name === 'AbortError') return '在线模型响应超时，请稍后重试，答案已保存。';
    if (/HTTP 401|HTTP 403/.test(message)) return '模型供应商拒绝了当前配置，请检查 API Key 和模型权限。';
    if (/HTTP 429/.test(message)) return '模型供应商正在限流或额度不足，请稍后重试。';
    if (/格式|结构化|可核对/.test(message)) return '模型没有返回完整且可核对的逐项判断，请重试或切换已配置的模型。';
    return '在线评估暂时失败，请检查模型连接后重试；答案已保留。';
  }

  async function analyzeSubmittedPractice(id, submissionId, answer) {
    const p = window.Lab.exercise(id);
    if (!p || !submissionId || !answer) return;
    if (practiceAnalysisInFlight.get(id) === submissionId) return;
    if (!practiceModelReady()) {
      window.Lab.savePracticeAnalysis(id, submissionId, Object.assign(
        window.PracticeCoach.localAnalysis(p, answer), { notice: '尚未启用在线模型，因此没有判断这份方案是否正确。' }));
      if (parseHash().route === 'practice-detail' && parseHash().id === id) render();
      return;
    }
    practiceAnalysisInFlight.set(id, submissionId);
    if (parseHash().route === 'practice-detail' && parseHash().id === id) render();
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 60000);
    try {
      const raw = await window.LLM.analyzePractice(p, answer, controller.signal);
      const specific = window.PracticeCoach.normalizeModelAnalysis(raw, p, answer);
      if (!specific) throw new Error('模型未返回完整、可核对的逐项评估');
      window.Lab.savePracticeAnalysis(id, submissionId, specific);
    } catch (error) {
      window.Lab.savePracticeAnalysis(id, submissionId, Object.assign({}, window.PracticeCoach.localAnalysis(p, answer), {
        notice: practiceFailureReason(error) + ' 当前仅展示本地结构提示，尚未判定正确性。'
      }));
    } finally {
      clearTimeout(timer);
      if (practiceAnalysisInFlight.get(id) === submissionId) practiceAnalysisInFlight.delete(id);
      renderSidebar();
      if (parseHash().route === 'practice-detail' && parseHash().id === id) render();
    }
  }

  async function analyzeDailyDecomposition(dayNo, submissionId, answer, type, reviewId) {
    type = type || 'core';
    const key = type === 'review' ? 'review:' + reviewId : 'core:' + dayNo;
    const reviewRun = type === 'review' ? window.DailyDecomposition.reviewRun(reviewId) : null;
    const task = reviewRun ? reviewRun.task : window.DailyDecomposition.task(dayNo);
    if (!task || !submissionId || !answer || dailyDecompositionInFlight.get(key) === submissionId) return;
    const rubricTask = Object.assign({ id: type === 'review' ? 'daily-review-' + reviewRun.skill : 'daily-decomposition-' + dayNo }, task);
    const saveResult = function (result) {
      return type === 'review' ? window.DailyDecomposition.saveReviewAnalysis(reviewId, submissionId, result) :
        window.DailyDecomposition.saveAnalysis(dayNo, submissionId, result);
    };
    if (!practiceModelReady()) {
      saveResult(Object.assign(window.PracticeCoach.localAnalysis(rubricTask, answer),
        { notice: '尚未启用在线模型，因此没有判断这份需求拆解是否正确。' }));
      if (parseHash().route === 'daily-decomposition') render();
      return;
    }
    dailyDecompositionInFlight.set(key, submissionId);
    if (parseHash().route === 'daily-decomposition') render();
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 60000);
    try {
      const raw = await window.LLM.analyzePractice(rubricTask, answer, controller.signal);
      const specific = window.PracticeCoach.normalizeModelAnalysis(raw, rubricTask, answer);
      if (!specific) throw new Error('模型未返回完整、可核对的逐项评估');
      saveResult(specific);
    } catch (error) {
      saveResult(Object.assign({}, window.PracticeCoach.localAnalysis(rubricTask, answer), {
        notice: practiceFailureReason(error) + ' 当前仅展示本地结构提示，尚未判定正确性。'
      }));
    } finally {
      clearTimeout(timer);
      if (dailyDecompositionInFlight.get(key) === submissionId) dailyDecompositionInFlight.delete(key);
      if (parseHash().route === 'daily-decomposition') render();
    }
  }

  /* ============================================================
     视图：AI PM 面试测评
     ============================================================ */
  function scoreTone(score) {
    if (score >= 85) return 'var(--green)';
    if (score >= 60) return 'var(--blue)';
    if (score >= 40) return 'var(--orange)';
    return 'var(--red)';
  }

  function interviewPlanHTML(compact) {
    const plan = window.Lab.plan();
    if (!plan) return '';
    const undone = plan.days.filter(function (d) { return !d.done; });
    if (compact) {
      const next = undone[0];
      return '<div class="interview-plan-strip"><div><b>面试训练计划</b><span>' +
        (next ? '第 ' + next.day + ' 天 · ' + esc(next.title) : '计划已完成，可以复测了') + '</span></div>' +
        '<button class="btn sm" data-route="interview">查看计划 →</button></div>';
    }
    let html = '<div class="interview-plan"><div class="interview-plan-head"><div><h2>评分生成的学习计划</h2>' +
      '<p>' + esc(plan.strategy || '优先补最低分的三个维度，完成后重新测评。') + '</p></div><span class="tag blue">' +
      plan.days.length + ' 天</span></div><div class="interview-plan-days">';
    plan.days.forEach(function (d) {
      const dim = window.INTERVIEW_DIMS[d.dim];
      html += '<div class="plan-day' + (d.done ? ' done' : '') + '">' +
        '<button class="plan-day-check" data-plan-day="' + d.day + '" aria-label="切换第 ' + d.day + ' 天完成状态">' + (d.done ? '✓' : d.day) + '</button>' +
        '<div class="plan-day-main"><div><b>' + esc(d.title) + '</b><span class="tag">' + esc(dim.name) + '</span></div>' +
        '<span class="tiny">约 ' + d.min + ' 分钟</span>';
      if (d.kind === 'terms') {
        html += '<div class="plan-day-links">' + d.termIds.map(function (id) {
          const t = T(id); return t ? '<button data-goto="term:' + id + '">' + esc(t.name) + '</button>' : '';
        }).join('') + '</div>';
      } else if (d.kind === 'practice') {
        html += '<div class="plan-day-links"><button data-goto="practice/' + d.practiceId + '">打开实战练习 →</button></div>';
      } else {
        html += '<div class="plan-day-links"><button data-assess-start="1">重新测评 →</button></div>';
      }
      html += '</div></div>';
    });
    return html + '</div></div>';
  }

  function viewInterviewResult(iv) {
    const result = iv.result;
    const questions = window.Lab.interviewQuestions();
    const wrong = questions.map(function (q, i) { return { q: q, answer: iv.answers[i] }; })
      .filter(function (x) { return x.q.type === 'mcq' && (!x.answer || !x.answer.correct); });
    const openAnswers = questions.map(function (q, i) { return { q: q, answer: iv.answers[i] }; })
      .filter(function (x) { return x.q.type === 'open' && x.answer; });
    const reviewNote = result.reviewCount ? '变式复测通过 ' + result.reviewCorrect + '/' + result.reviewCount + '。' : '';
    let html = '<div class="page"><div class="result-head"><div class="score-disc" style="--score:' + result.score + ';--score-color:' + scoreTone(result.score) + '"><b>' + result.score + '</b><span>/100</span></div>' +
      '<div><h1>' + esc(result.label) + '</h1><p class="lead">客观题答对 ' + result.correct + '/' + (result.objectiveTotal || 12) + '，开放题量表 ' +
      Math.round((result.types && result.types.open ? result.types.open.points : 0) * 10) / 10 + '/40。' + esc(reviewNote) + '</p>' +
      '<button class="btn" data-assess-start="1">重新测评</button></div></div>' +
      '<h2>八维能力诊断</h2><div class="dimension-list">';
    Object.keys(window.INTERVIEW_DIMS).forEach(function (k) {
      const d = window.INTERVIEW_DIMS[k], s = result.dims[k] ? result.dims[k].score : 0;
      html += '<div class="dimension-row"><div class="dimension-copy"><b>' + esc(d.name) + '</b><span>' + esc(d.desc) + '</span></div>' +
        '<div class="dimension-bar"><i style="width:' + s + '%;background:' + scoreTone(s) + '"></i></div><strong>' + s + '</strong></div>';
    });
    html += '</div>' + interviewPlanHTML(false);
    if (wrong.length) {
      html += '<h2>客观题错题</h2><div class="wrong-list">' + wrong.map(function (x) {
        const correct = (x.q.options || []).find(function (o) { return o.id === x.q.correctOptionId; });
        const selected = (x.q.options || []).find(function (o) { return x.answer && o.id === x.answer.value; });
        const feedback = Object.assign({ correct: false, selectedOptionText: selected ? selected.text : '未选择', correctOptionText: correct ? correct.text : '—', explanation: x.q.explanation },
          window.Explanations.interview(x.q, selected ? selected.id : ''));
        return '<details><summary>' + esc(x.q.prompt) + '</summary>' + answerExplanationHTML(feedback) +
          aiHelpRow('interview', x.q.id, '', true, x.answer && x.answer.value) + '</details>';
      }).join('') + '</div>';
    }
    if (openAnswers.length) {
      html += '<h2>开放题复盘</h2><div class="wrong-list">' + openAnswers.map(function (x) {
        return '<details><summary>' + esc(x.q.prompt) + ' <span class="tag">' + Math.round((x.answer.score || 0) * 10) / 10 + '/5</span></summary>' +
          '<p><b>你的回答：</b>' + esc(x.answer.text) + '</p><p><b>参考结构：</b>' + esc(x.q.answerOutline) + '</p>' +
          aiHelpRow('interview', x.q.id, '', true) + '</details>';
      }).join('') + '</div>';
    }
    return html + '</div>';
  }

  function viewInterview() {
    const iv = window.Lab.interview();
    if (iv.completedAt && iv.result) return viewInterviewResult(iv);
    if (iv.startedAt) {
      const questions = window.Lab.interviewQuestions();
      const feedback = iv.feedback;
      const idx = feedback ? iv.answers.length - 1 : iv.answers.length;
      const q = questions[idx];
      if (!q) return '<div class="page"><div class="empty">测评状态异常，请重新开始。<br><br><button class="btn" data-assess-start="1">重新开始</button></div></div>';
      const dim = window.INTERVIEW_DIMS[q.dimension];
      let html = '<div class="page assessment-page"><div class="assessment-top"><div><span>第 ' + (idx + 1) + ' / ' + questions.length + ' 题</span><b>' + esc(dim.name) + '</b></div>' +
        '<div class="assessment-progress"><i style="width:' + Math.round(idx / questions.length * 100) + '%"></i></div></div>' +
        '<div class="assessment-session-warning">本轮需要连续完成。刷新页面或退出测评会作废当前答案，返回后重新抽题计分。</div>' +
        '<div class="assessment-card"><div class="assessment-question-meta"><span>随机题</span>' +
        (q.review ? '<span class="review">变式复测</span>' : '<span>首次抽到</span>') +
        '<span>' + (q.difficulty === 1 ? '基础' : q.difficulty === 2 ? '进阶' : '高阶') + '</span></div><h1>' + esc(q.prompt) + '</h1>';
      if (q.type === 'mcq') {
        html += '<div class="assessment-options">' + q.options.map(function (o, i) {
          let cls = '', disabled = '';
          if (feedback) {
            disabled = ' disabled';
            if (o.id === feedback.correctOptionId) cls = ' correct';
            else if (o.id === feedback.selectedOptionId) cls = ' wrong';
          }
          return '<button class="' + cls + '" data-assess-answer="' + esc(o.id) + '"' + disabled + '><span>' + 'ABCDE'[i] + '</span>' + esc(o.text) + '</button>';
        }).join('') + '</div>';
        if (feedback) {
          html += answerExplanationHTML(feedback) + aiHelpRow('interview', q.id, '', true, feedback.selectedOptionId) +
            '<div class="assessment-open-actions"><button class="btn primary" data-assess-next="1">' +
            (iv.answers.length >= questions.length ? '查看测评结果' : '下一题 →') + '</button></div>';
        } else {
          html += '<p class="assessment-note">选择后先查看解析，再进入下一题。</p>';
        }
        return html + '</div></div>';
      }
      const pending = iv.pendingOpen;
      if (!pending || pending.questionId !== q.id) {
        html += '<textarea id="assessmentOpenAnswer" class="assessment-open-answer" placeholder="先写结论，再写判断依据、关键动作和验证方式。至少 20 个字。"></textarea>' +
          '<div class="assessment-open-actions"><span class="tiny">回答只保存在当前浏览器。</span><button class="btn primary" data-assess-open-submit="1">查看评分要点</button></div></div></div>';
        return html;
      }
      html += '<div class="assessment-your-answer"><b>你的回答</b><p>' + esc(pending.text) + '</p></div>' +
        '<div class="assessment-rubric"><h2>根据自己的回答勾选已覆盖要点</h2>' + (q.rubric || []).map(function (r) {
          return '<label><input type="checkbox" value="' + esc(r.id) + '"> <span>' + esc(r.label) + '</span></label>';
        }).join('') + '</div><div class="assessment-outline"><b>参考结构</b><p>' + esc(q.answerOutline) + '</p></div>' +
        aiHelpRow('interview', q.id, '', true) +
        '<div class="assessment-open-actions"><span class="tiny">AI 点评不会改变量表得分。</span><button class="btn primary" data-assess-open-score="1">确认评分并继续</button></div></div></div>';
      return html;
    }

    const last = (iv.history || []).slice(-1)[0];
    const sessionSize = window.Lab.interviewSessionSize();
    const bankSize = window.Lab.interviewBankSize();
    let html = '<div class="page interview-intro"><h1>AI PM 面试测评</h1>' +
      '<p class="lead">每次从 ' + bankSize + ' 道精选题中分层抽取 12 道客观题与 8 道开放题，覆盖八个能力维度。答对过的知识点仍会换一种问法复测。</p>' +
      (iv.lastAbortReason ? '<div class="callout yellow"><span class="emo">↻</span><div class="ct"><b>上一轮测评已作废</b><br>' +
        (iv.lastAbortReason === 'refresh' ? '页面曾被刷新或重新打开' : '你在完成前退出了测评') +
        '，未完成答案没有计入成绩和题目统计。请重新开始测评。</div></div>' : '') +
      '<div class="assessment-facts"><div><b>' + sessionSize + '</b><span>每次抽题</span></div><div><b>' + bankSize + '</b><span>精选题库</span></div><div><b>25</b><span>分钟左右</span></div></div>' +
      '<div class="dimension-preview">';
    Object.keys(window.INTERVIEW_DIMS).forEach(function (k) {
      const d = window.INTERVIEW_DIMS[k];
      html += '<div><b>' + esc(d.name) + '</b><span>' + esc(d.desc) + '</span></div>';
    });
    html += '</div>' + (last ? '<div class="last-score">上次得分 <b>' + last.score + '</b> / 100</div>' : '') +
      '<button class="btn primary assessment-start" data-assess-start="1">开始测评</button>' +
      '<p class="tiny">题目、题序和 3–5 个选项顺序都会随机；开放题按稳定量表自评，AI 仅提供可选点评。</p></div>';
    return html;
  }

  /* ============================================================
     视图：复习队列
     ============================================================ */
  function myTabs(active) {
    return '<div class="my-tabs" aria-label="我的学习分区">' +
      '<button class="' + (active === 'progress' ? 'active' : '') + '" data-route="my">学习进度</button>' +
      '<button class="' + (active === 'profile' ? 'active' : '') + '" data-route="profile">导师画像</button>' +
      '<button class="' + (active === 'review' ? 'active' : '') + '" data-route="review">复习队列</button>' +
      '<button class="' + (active === 'wrongbook' ? 'active' : '') + '" data-route="wrongbook">错题本</button>' +
      '<button class="' + (active === 'settings' ? 'active' : '') + '" data-route="settings">设置与记忆</button></div>';
  }

  function viewWrongBook() {
    const memory = window.LearnerMemory;
    const summary = memory.summary();
    const rows = memory.entries();
    let html = '<div class="page wrongbook-page"><h1>我的学习</h1>' + myTabs('wrongbook') +
      '<h2>错题本</h2><p class="lead">先看当时错选了什么，再判断是不是反复出现的模式。一次答错只算线索；跨日换题答对才算稳定掌握。</p>' +
      '<div class="wrongbook-overview"><div><b>' + summary.totalWrong + '</b><span>累计错题记录</span></div>' +
      '<div><b>' + summary.active + '</b><span>待巩固知识点</span></div>' +
      '<div><b>' + summary.repeatedPatterns + '</b><span>重复出现的错因线索</span></div></div>';
    if (!rows.length) return html + '<div class="empty">还没有错题记录。做完学习测验后，这里会保留题目、你的选择与复习安排。</div>' +
      '<button class="btn primary" data-route="home">去今日学习 →</button></div>';
    rows.forEach(function (row) {
      const statusCls = row.status.key === 'mastered' ? 'green' : row.status.key === 'weak' ? 'red' : 'orange';
      const due = row.dueAt ? new Date(row.dueAt).toLocaleDateString('zh-CN') : '待安排';
      html += '<section class="wrongbook-item"><div class="wrongbook-top"><div><button class="wrongbook-term" data-goto="term:' + escAttr(row.termId) + '">' +
        esc(row.term.name) + ' →</button><span class="tag ' + statusCls + '">' + esc(row.status.label) + '</span></div>' +
        '<span class="tiny">答错 ' + row.wrong + ' 次 · 下次复测 ' + due + '</span></div>' +
        '<div class="wrongbook-patterns">' + row.patterns.filter(function (p) { return p.wrong > 0; }).map(function (p) {
          return '<span class="wrongbook-pattern" title="' + escAttr(p.state) + '">' + esc(p.label) + ' · ' + p.wrong +
            ' 次 <small>' + esc(p.state) + '</small></span>';
        }).join('') + '</div>' +
        '<div class="wrongbook-actions"><button class="btn sm primary" data-wrong-practice="' + escAttr(row.termId) + '">做两道变式巩固</button>' +
        '<button class="btn sm" data-memory-mark="not_yet" data-memory-term="' + escAttr(row.termId) + '">标记未掌握</button>' +
        '<button class="btn sm" data-memory-mark="mastered" data-memory-term="' + escAttr(row.termId) + '">自评已掌握</button></div>';
      if (row.recent.length) {
        html += '<details class="wrongbook-evidence"><summary>查看最近 ' + row.recent.length + ' 道原始错题</summary><div>' +
          row.recent.map(function (a) { return '<article><span class="tiny">' + new Date(a.at).toLocaleString('zh-CN') +
            ' · ' + (memory.labels[a.variantType] || '场景应用') + '</span><b>' + esc(a.prompt) + '</b>' +
            '<p>你选：' + esc(a.selectedText) + '</p><p>正确：' + esc(a.correctText) + '</p>' +
            '<small>' + esc(a.explanation) + '</small></article>'; }).join('') + '</div></details>';
      } else html += '<p class="tiny wrongbook-legacy">旧记录仅保留知识点、题目 ID 与次数，升级前没有保存当时的具体选项；今后的错题会完整记录。</p>';
      html += '</section>';
    });
    return html + '</div>';
  }

  function viewMentorProfile() {
    const p = window.Mentor.profile();
    const recommendations = window.Mentor.recommend(6);
    const names = function (id) { const term = T(id); return term ? term.name : id; };
    let html = '<div class="page mentor-profile"><h1>我的学习</h1>' + myTabs('profile') +
      '<h2>导师画像</h2><p class="lead">这里展示导师记下的具体信号。它会影响追问讲法和补充讲解；每次归纳都能回到原始记录核对。</p>' +
      '<div class="mentor-profile-stats"><div><b>' + p.signalCount + '</b><span>学习信号</span></div>' +
      '<div><b>' + p.status.got + '</b><span>已掌握概念</span></div>' +
      '<div><b>' + p.status.confused + '</b><span>当前卡住</span></div>' +
      '<div><b>' + p.quizRight + '/' + (p.quizRight + p.quizWrong) + '</b><span>答题正确</span></div></div>';
    const declared = window.Mem.state.learnerProfile || {};
    html += '<section class="learner-profile-strip"><div><span class="tiny">你确认的学习信息</span><p>' +
      (declared.goal ? '目标：' + esc(declared.goal) : '还未填写学习目标') +
      (declared.background ? ' · 背景：' + esc(declared.background) : '') +
      (declared.dailyMinutes ? ' · 每日 ' + declared.dailyMinutes + ' 分钟' : '') +
      '</p></div><button class="btn sm" data-route="settings">修改画像</button></section>';
    html += '<section class="mentor-summary"><div class="mentor-section-label">当前画像</div>' +
      (p.summary && p.summary.text
        ? '<p>' + esc(p.summary.text) + '</p><div class="tiny">' +
          (p.summary.mode === 'model' ? '在线模型归纳' : '依据学习信号整理') + ' · ' + new Date(p.summary.at).toLocaleString('zh-CN') + '</div>'
        : '<p class="muted">还没有足够记录。追问或做题累积 6 条信号后，这里会形成一份简短画像。</p>') +
      '</section>';
    function bars(title, rows, empty) {
      const max = Math.max(1, ...rows.map(function (x) { return x.score; }));
      return '<section class="mentor-bars"><h2>' + title + '</h2>' +
        (rows.some(function (x) { return x.score > 0; })
          ? rows.map(function (x) {
            return '<div class="mentor-bar-row"><span>' + esc(x.label) + '</span><div class="bar"><i style="width:' +
              Math.round(x.score / max * 100) + '%"></i></div><b>' + x.score + '</b></div>';
          }).join('') : '<p class="tiny">' + empty + '</p>') + '</section>';
    }
    html += bars('常见困难', p.difficulty, '暂无足够信号；可以在任一知识点追问哪里没懂。') +
      bars('有效讲法', p.style, '只有能判断讲法确实有帮助时才会记录。');
    html += '<section class="mentor-next"><h2>接下来学什么</h2><p class="tiny">卡住的概念优先；其余按先修、薄弱类别和刚学会的内容排序。今日课程计划仍按当天进度执行。</p>' +
      '<div class="mentor-next-list">' + recommendations.map(function (x) {
        return '<button type="button" data-goto="term:' + escAttr(x.id) + '"><span><b>' + esc(x.name) + '</b>' +
          '<small>' + esc(x.why) + (x.missing.length ? ' · 先补 ' + esc(x.missing.map(names).join('、')) : '') +
          '</small></span><span aria-hidden="true">→</span></button>';
      }).join('') + '</div></section>';
    html += '<section class="mentor-evidence"><h2>最近的学习信号</h2>' +
      (p.recent.length ? '<div class="mentor-signal-list">' + p.recent.map(function (s) {
        const diff = (s.difficulty || []).map(function (key) { return window.Mentor.DIFFICULTIES[key]; }).filter(Boolean);
        const style = (s.styleWorked || []).map(function (key) { return window.Mentor.STYLES[key]; }).filter(Boolean);
        const understood = { yes: '已理解', partly: '仍在理解', no: '还没懂' }[s.understood] || '仍在理解';
        return '<div class="mentor-signal-row"><div><button type="button" data-goto="term:' + escAttr(s.termId) + '">' +
          esc(names(s.termId)) + '</button><span>' + new Date(s.at).toLocaleDateString('zh-CN') + '</span></div>' +
          '<p>' + esc(s.note || '未记录具体备注') + '</p><small>' + esc(understood) +
          (diff.length ? ' · 困难：' + esc(diff.join('、')) : '') +
          (style.length ? ' · 有效讲法：' + esc(style.join('、')) : '') +
          ' · ' + (s.source === 'quiz' ? '来自答题' : s.source === 'chat-model' ? '在线导师判断' : '依据追问整理') + '</small></div>';
      }).join('') + '</div>' : '<div class="empty">还没有学习信号。打开知识点提问或答题后会显示在这里。</div>') +
      '</section><p class="tiny">学习信号随现有记忆文件同步；在「设置与记忆」可导出或清空全部记录。</p></div>';
    return html;
  }

  function viewReview() {
    const due = window.SpacedReview.due();
    const dueIds = new Set(due.map(function (r) { return r.termId; }));
    const q = window.Mem.reviewQueue(99).filter(function (r) { return !dueIds.has(r.term.id); });
    const longTerm = window.SpacedReview.summary();
    const session = window.LearningQuiz.spaced();
    let html = '<div class="page"><h1>我的学习</h1>' + myTabs('review') + '<h2>到期复测</h2>' +
      '<p class="lead">当天答对只说明当前会做；隔天换题答对，才逐步计入长期掌握。答错后约 1 天再复测，连续通过则逐渐拉开间隔。</p>' +
      '<div class="spaced-overview"><div><b>' + due.length + '</b><span>个知识点到期</span></div><div><b>' +
      (longTerm.score == null ? '待复测' : longTerm.score + '%') + '</b><span>长期掌握度 · ' + longTerm.mastered + '/' + longTerm.total + '</span></div>' +
      ((session && !session.completedAt) ? '<button class="btn primary" data-route="spaced">继续复测 →</button>' :
        due.length ? '<button class="btn primary" data-spaced-start="1">开始到期复测 →</button>' :
        '<span class="spaced-next">' + (longTerm.nextAt ? '下次预计 ' + new Date(longTerm.nextAt).toLocaleDateString('zh-CN') : '学习后会自动安排') + '</span>') + '</div>';

    if (due.length) {
      html += '<div class="spaced-due-list">' + due.slice(0, 8).map(function (r) {
        const term = T(r.termId);
        return '<div><b>' + esc(term.name) + '</b><span>' +
          (r.lastReviewedAt ? '上次复测' + (r.successStreak ? '答对' : '答错') : '等待首次跨日复测') +
          ' · 优先换题干与考查角度</span></div>';
      }).join('') + '</div>';
    }
    html += '<h2>其他薄弱概念</h2><p class="lead">这里按答题表现和距离上次学习的时间排序；到期复测以顶部时间表为准。</p>';

    if (!q.length) {
      html += '<div class="empty">目前没有其他薄弱概念。</div>';
      return html + '</div>';
    }
    html += '<div class="term-list">';
    q.forEach(function (x) {
      const lv = masteryLabel(x.term.id);
      const days = x.days < 1 ? '今天' : Math.floor(x.days) + ' 天前';
      html += '<div class="term-row" data-goto="term:' + x.term.id + '">' + masteryDot(x.term.id) +
        '<div style="flex:0 0 150px"><div class="nm">' + esc(x.term.name) + '</div><div class="en">' + esc(x.term.en) + '</div></div>' +
        '<div class="one">' + esc(x.term.one) + '</div>' +
        '<span class="tag">' + lv.label + '</span>' +
        '<span class="tiny">' + days + '</span></div>';
    });
    return html + '</div></div>';
  }

  /* ============================================================
     视图：掌握度
     ============================================================ */
  function viewMastery() {
    const prof = window.Mem.catProfile();
    const hp = window.Mem.habits();
    const lv = window.Mem.level();
    let html = '<div class="page"><h1>我的学习</h1>' + myTabs('progress') + '<h2>学习进度</h2>' +
      '<p class="lead">这里是我对你的长期记忆。它会跨会话保留，并决定我怎么给你讲新东西。</p>';
    const longTerm = window.SpacedReview.summary();
    const today = window.LearningQuiz.dailyResult();
    const reinforcement = window.LearningQuiz.reinforcementProgress();
    html += '<div class="mastery-compare"><div><span>今日答对率</span><b>' + (today ? today.score + '%' : '待答题') + '</b><small>只统计今天的题目</small></div>' +
      '<div><span>巩固正确率</span><b>' + (reinforcement && reinforcement.verified ? reinforcement.score + '%' : reinforcement && reinforcement.wrongIds.length ? '待两轮' : '—') +
      '</b><small>' + (reinforcement && reinforcement.wrongIds.length ? '每个原错题知识点至少两轮后统计' : today ? '今天没有待巩固错题' : '完成今日答题后安排') + '</small></div>' +
      '<div><span>长期掌握度</span><b>' + (longTerm.score == null ? '待复测' : longTerm.score + '%') +
      '</b><small>跨日掌握 ' + longTerm.mastered + '/' + longTerm.total + ' 个知识点</small></div></div>' +
      '<p class="tiny mastery-definition">一个知识点需在两个不同日期的到期复测中答对，才计入长期掌握；答错后重新安排复测。</p>' +
      (longTerm.due ? '<button class="btn sm" data-spaced-start="1">复测到期的 ' + longTerm.due + ' 个知识点 →</button>' : '');

    /* 学习习惯 */
    html += '<h2>学习习惯</h2><div class="card">' +
      '<div class="habit-row" style="margin-bottom:14px">' +
      statBox(hp.totalMin, '分钟', '累计学习') +
      statBox(hp.avgSessionMin, '分钟', '单次平均') +
      statBox(hp.sessions, '次', '学习会话') +
      statBox(hp.streak, '天', '连续学习') +
      statBox(hp.completion + '%', '', '有效完成度') +
      (hp.askPref ? statBox(hp.askPref.pct + '%', '', hp.askPref.label) : statBox(hp.askTotal, '次', '累计追问')) +
      '</div>' +
      hourChart(hp.hourHist) +
      '</div>';

    /* 水平构成 */
    html += '<h2>综合学习画像</h2><div class="card">' +
      '<div style="display:flex;align-items:baseline;gap:10px;margin-bottom:12px">' +
      '<span style="font-size:20px;font-weight:700;color:' + lv.grade.color + '">' + lv.grade.name + '</span>' +
      '<span class="muted">' + lv.score + ' / 100</span>' +
      '<span class="tiny ' + lv.trend.dir + '">' + esc(lv.trend.label) + '</span></div>';
    lv.parts.forEach(function (x) {
      html += '<div style="margin-bottom:12px"><div class="pp-top"><span>' + x.label + '</span><b>' + x.v + '</b></div>' +
        '<div class="bar"><i style="width:' + x.v + '%;background:' + lv.grade.color + '"></i></div>' +
        '<div class="tiny">' + esc(x.note) + '</div></div>';
    });
    (function () {
      const hist = (window.Mem.state.level || {}).history || [];
      if (hist.length >= 2) {
        const recent = hist.slice(-14);
        const max = Math.max.apply(null, recent.map(function (h) { return h.score; })) || 1;
        html += '<div class="tiny" style="margin-top:14px;margin-bottom:6px">水平走势（近 ' + recent.length + ' 天）</div>' +
          '<div class="spark">' + recent.map(function (h) {
            return '<i style="height:' + Math.max(4, Math.round(h.score / max * 100)) + '%;background:' + lv.grade.color +
              '" title="' + h.score + ' 分"></i>';
          }).join('') + '</div>';
      }
    })();
    html += '</div>';

    html += '<h2>四类内容 · 健康度</h2><div class="grid2">';
    prof.forEach(function (c) {
      const s = c.score === null ? 0 : c.score;
      html += '<div class="cat-card' + (c.weak ? ' weak' : '') + '">' +
        '<div class="cat-top"><span class="cat-name">' + c.name + '</span>' +
        (c.weak ? '<span class="tag red">理解吃力</span>' : (c.attempts === 0 ? '<span class="tag">未开始</span>' : '<span class="tag green">正常</span>')) + '</div>' +
        '<div class="tiny">' + c.hint + '</div>' +
        '<div class="bar"><i style="width:' + s + '%;background:' + (c.weak ? '#e03e3e' : c.color) + '"></i></div>' +
        '<div class="cat-nums"><span>答对 ' + c.right + '</span><span>答错 ' + c.wrong + '</span>' +
        '<span>标记不懂 ' + c.confused + '</span><span>懂了 ' + c.cleared + '</span></div></div>';
    });
    html += '</div>';

    html += '<h2>全部概念</h2><div class="heat">';
    window.TERMS.forEach(function (t) {
      const r = window.Mem.state.terms[t.id];
      const m = r ? r.mastery : 0;
      const lv = masteryLabel(t.id);
      html += '<div class="heat-cell" data-goto="term:' + t.id + '">' +
        '<div class="hn">' + esc(t.name) + '</div>' +
        '<div class="tiny">' + lv.label + '</div>' +
        '<div class="hb"><i style="width:' + Math.round(m / 5 * 100) + '%;background:' + lv.color + '"></i></div></div>';
    });
    html += '</div>';

    // 最近行为
    const ev = (window.Mem.state.events || []).slice(0, 14);
    if (ev.length) {
      html += '<h2>最近的学习行为</h2><div class="card">';
      ev.forEach(function (e) {
        const t = e.termId ? T(e.termId) : null;
        const map = {
          view: '浏览了', quiz_right: '答对了', quiz_wrong: '答错了',
          confused: '标记「还是不懂」', cleared: '标记「我懂了」'
        };
        html += '<div style="display:flex;gap:8px;padding:5px 0;border-bottom:1px solid var(--border);font-size:13px">' +
          '<span class="tiny" style="flex:0 0 96px">' + timeAgo(e.t) + '</span>' +
          '<span>' + (map[e.type] || e.type) + '</span>' +
          (t ? '<b style="font-weight:500">' + esc(t.name) + '</b>' : '') +
          (e.source === 'chat' ? '<span class="tag purple">来自对话</span>' : '') + '</div>';
      });
      html += '</div>';
    }

    html += '<div class="divider"></div>' +
      '<div class="callout"><span class="emo">🧠</span><div class="ct"><b>记忆是怎么影响你的体验的</b><br>' +
      '· 某类内容健康度低于 55% → 打开该类术语时自动进入<b>小白模式</b><br>' +
      '· 标记不懂 / 答错 → 该术语进入复习队列顶部<br>' +
      '· 追问与答题会形成可见学习信号；积累后归纳画像，在「导师画像」里逐条核对<br>' +
      '· 这些数据只存在你自己的浏览器里，可以在「设置与记忆」里导出或清空。</div></div>';

    return html + '</div>';
  }

  function hourChart(hist) {
    hist = hist || new Array(24).fill(0);
    const max = Math.max.apply(null, hist) || 1;
    let s = '<div class="tiny" style="margin-bottom:6px">活跃时段分布</div><div class="hours">';
    for (let i = 0; i < 24; i++) {
      const h = Math.round(hist[i] / max * 100);
      s += '<i style="height:' + Math.max(2, h) + '%' + (hist[i] > 0.5 ? ';background:#2383e2' : '') +
        '" title="' + i + ' 点 · ' + Math.round(hist[i]) + ' 分钟"></i>';
    }
    return s + '</div><div class="hours-x"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>';
  }

  function timeAgo(ts) {
    const d = (Date.now() - ts) / 1000;
    if (d < 60) return '刚刚';
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    return Math.floor(d / 86400) + ' 天前';
  }

  /* ============================================================
     视图：术语详情
     ============================================================ */
  function quickUnderstandHTML(t) {
    const q = window.KnowledgeRelations.quick(t.id);
    if (!q) return '';
    return '<section class="concept-quick" aria-label="快速理解">' +
      '<div><span>它是什么</span><p>' + esc(q.meaning) + '</p></div>' +
      '<div><span>什么时候用</span><p>' + esc(q.useWhen) + '</p></div>' +
      '<div><span>典型场景</span><p>' + esc(q.scenario) + '</p></div></section>';
  }

  function relationGroupHTML(title, desc, items, cls) {
    if (!items || !items.length) return '';
    return '<section class="relation-group ' + cls + '"><div class="relation-group-head"><b>' + title + '</b><span>' + desc + '</span></div><div class="relation-list">' +
      items.map(function (r) {
        return '<button type="button" class="relation-node" data-goto="term:' + esc(r.id) + '">' +
          '<span class="relation-link">' + (cls === 'prerequisite' ? '先修' : cls === 'extension' ? '延伸' : '协同') + '</span>' +
          '<b>' + esc(r.name) + '</b><span class="relation-one">' + esc(r.one) + '</span>' +
          '<span class="relation-reason">' + esc(r.reason) + '</span></button>';
      }).join('') + '</div></section>';
  }

  function mindText(text, max) {
    const s = String(text || '').replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function mindMapSVG(t, rel, kbTopics) {
    const groups = [
      { key: 'prerequisite', title: '先修知识', items: rel.prerequisite, cls: 'prerequisite' },
      { key: 'companion', title: '协同概念', items: rel.companion, cls: 'companion' },
      { key: 'extension', title: '后续延伸', items: rel.extension, cls: 'extension' },
      { key: 'knowledge', title: '专题阅读', cls: 'knowledge', items: (kbTopics || []).slice(0, 3).map(function (x) {
        return { id: x.id, name: x.title, one: x.summary, reason: '从课程概念延伸到「' + x.title + '」的产品应用。', goto: 'kb/' + x.id };
      }) }
    ].filter(function (g) { return g.items && g.items.length; });
    const total = groups.reduce(function (n, g) { return n + g.items.length; }, 0);
    const height = Math.max(620, total * 72 + 90);
    const rootY = height / 2 - 34;
    let paths = '', hubs = '', leaves = '';

    groups.forEach(function (group, gi) {
      const centerY = height * (gi + 1) / (groups.length + 1);
      const hubY = centerY - 23;
      paths += '<path class="mind-branch ' + group.cls + '" d="M250 ' + (rootY + 34) + ' C285 ' + (rootY + 34) + ' 285 ' + centerY + ' 320 ' + centerY + '"/>';
      hubs += '<g class="mind-hub ' + group.cls + '"><rect x="320" y="' + hubY + '" width="154" height="46" rx="12"/>' +
        '<text x="397" y="' + (hubY + 28) + '" text-anchor="middle">' + esc(group.title) + '</text></g>';
      const startY = centerY - (group.items.length * 66) / 2;
      group.items.forEach(function (item, i) {
        const y = startY + i * 66;
        paths += '<path class="mind-leaf-line ' + group.cls + '" d="M474 ' + centerY + ' C515 ' + centerY + ' 515 ' + (y + 26) + ' 556 ' + (y + 26) + '"/>';
        leaves += '<g class="mind-leaf ' + group.cls + '" role="button" tabindex="0" data-goto="' + escAttr(item.goto || ('term:' + item.id)) + '" aria-label="查看知识点：' + escAttr(item.name) + '">' +
          '<title>' + esc(item.reason) + '</title><rect x="556" y="' + y + '" width="390" height="54" rx="12"/>' +
          '<text class="mind-leaf-name" x="572" y="' + (y + 22) + '">' + esc(mindText(item.name, 20)) + '</text>' +
          '<text class="mind-leaf-desc" x="572" y="' + (y + 41) + '">' + esc(mindText(item.one, 38)) + '</text></g>';
      });
    });

    return '<div class="mindmap-scroll" tabindex="0" aria-label="' + escAttr(t.name) + ' 知识关联脑图，可横向滚动">' +
      '<svg class="mindmap" viewBox="0 0 980 ' + height + '" role="img" aria-label="以 ' + escAttr(t.name) + ' 为根节点的知识关联脑图">' +
      '<defs><marker id="mindArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z"/></marker></defs>' +
      paths + '<g class="mind-root"><rect x="30" y="' + rootY + '" width="220" height="68" rx="16"/>' +
      '<text class="mind-root-label" x="48" y="' + (rootY + 23) + '">当前知识点</text>' +
      '<text class="mind-root-name" x="48" y="' + (rootY + 48) + '">' + esc(mindText(t.name, 17)) + '</text></g>' + hubs + leaves + '</svg></div>';
  }

  function knowledgeMapHTML(t) {
    const rel = window.KnowledgeRelations.forTerm(t.id);
    const kbTopics = window.KnowledgeBase.forTerm(t.id);
    return '<div class="divider"></div><section class="knowledge-map"><div class="knowledge-map-head"><div><h2>知识关联地图</h2>' +
      '<p>从当前知识点展开先修、协同、延伸与专题阅读；点击节点可跳转，手机端可左右滑动查看完整脑图。</p></div></div>' + mindMapSVG(t, rel, kbTopics) +
      '<details class="relation-details"><summary>查看每条关联的解释</summary><div>' +
      relationGroupHTML('先修知识', '先理解这些，当前概念会更容易懂', rel.prerequisite, 'prerequisite') +
      relationGroupHTML('协同概念', '实际产品方案中通常会一起使用', rel.companion, 'companion') +
      relationGroupHTML('后续延伸', '掌握当前概念后继续学习', rel.extension, 'extension') +
      (kbTopics.length ? '<section class="relation-group knowledge"><div class="relation-group-head"><b>专题阅读</b><span>把当前概念连接到产品方法和业务应用</span></div><div class="kb-grid compact">' +
        kbTopics.map(knowledgeCardHTML).join('') + '</div></section>' : '') + '</div></details></section>';
  }

  function viewTerm(id) {
    const t = T(id);
    if (!t) return '<div class="page"><div class="empty">找不到这个术语</div></div>';
    const adapt = window.Mem.adaptFor(t);
    const cat = window.CATS[t.cat];

    let html = '<div class="page">';

    // 自适应横幅：说清楚「为什么这页长这样」
    const adaptWhy = [];
    if (adapt.simple && adapt.reason) {
      adaptWhy.push('处在<b>小白模式</b>：' + esc(adapt.reason) + '。下面会先讲「为什么需要它」，再讲「它是什么」。');
    }
    if (adapt.depth === 'shallow') adaptWhy.push('你还在起步阶段，<b>暂时收起了「容易踩的坑」</b>，先把故事听懂。');
    if (adapt.depth === 'deep') adaptWhy.push('你已经到「' + window.Mem.level().grade.name + '」水平，这一页会额外展开<b>容易踩的坑</b>。');
    if (adapt.attention.key === 'short') adaptWhy.push('当前是碎片/深夜时段，内容做了<b>精简</b>。');
    if (adaptWhy.length) {
      html += '<div class="simple-banner"><span class="emo">🎛️</span><div>' + adaptWhy.join('<br>') + '</div></div>';
    }

    html += '<div class="term-head">' +
      '<h1 class="term-title">' + esc(t.name) + '</h1>' +
      '<div class="term-en">' + esc(t.en) + '</div>' +
      '<div class="term-meta">' +
      '<span class="tag" style="background:' + cat.color + '14;color:' + cat.color + '">' + cat.name + '</span>' +
      '<span class="tag">' + (t.optional ? '延伸知识' : '第 ' + window.Curriculum.lessonNoOf(t.id) + ' 课') + ' · ' + esc(window.STAGES[t.stage].name) + '</span>' +
      '<span class="tag">难度 ' + '●'.repeat(t.level) + '○'.repeat(5 - t.level) + '</span>' +
      '</div><div class="term-memory-status">长期状态：' + esc(window.LearnerMemory ? window.LearnerMemory.status(t.id).label : masteryLabel(t.id).label) +
      ' · <button type="button" class="chip-inline" data-route="wrongbook">查看错题本</button></div>' +
      aiHelpRow('term', t.id, t.id, true) + '</div>';

    /* ---------- 如果它在今天的计划里：说清楚这是第几项、要做到什么才算完成 ---------- */
    html += planStripHTML(t);

    // 三段式快速理解
    html += quickUnderstandHTML(t);

    // 类比
    html += '<div class="sec"><div class="sec-h"><span class="ico">🥕</span>打个比方</div>' +
      '<div class="callout yellow"><span class="emo">🗣️</span><div class="ct">' + esc(t.analogy) + '</div></div></div>';

    // 小白模式：先修知识
    if (adapt.simple && adapt.prefix.length) {
      html += '<div class="sec simple-only"><div class="sec-h"><span class="ico">🧩</span>先看这个会更好懂</div>' +
        '<div class="related-chips">' + adapt.prefix.map(function (x) {
          return '<span class="chip" data-goto="term:' + x.id + '">' + masteryDot(x.id) + esc(x.name) +
            ' <span class="tiny">还没掌握</span></span>';
        }).join('') + '</div></div>';
    }

    // 详解（碎片/深夜时段精简为 2 条）
    html += '<div class="sec"><div class="sec-h"><span class="ico">📖</span>展开说说</div>';
    const steps = (adapt.show.steps || forceExpand) ? t.steps : t.steps.slice(0, 2);
    steps.forEach(function (s, i) {
      html += '<div class="steps-li"><span class="n">' + (i + 1) + '</span>' + esc(s) + '</div>';
    });
    const collapsed = !adapt.show.steps && !forceExpand && t.steps.length > 2;
    if (collapsed) {
      html += '<div class="tiny">其余 ' + (t.steps.length - 2) + ' 条已收起（现在是你的碎片时段）。' +
        '<span class="chip-inline" id="expandAll">全部展开</span></div>';
    }
    html += '</div>';

    // 例子
    html += '<div class="sec"><div class="sec-h"><span class="ico">🎬</span>举个例子</div>' +
      '<div class="callout"><span class="emo">📌</span><div class="ct">' + md(t.example) + '</div></div></div>';

    // PM 视角（起步阶段折叠）
    if (adapt.show.pm) {
      html += '<div class="sec"><div class="sec-h"><span class="ico">🧭</span>产品经理视角</div>' +
        '<div class="callout green"><span class="emo">💼</span><div class="ct">' + esc(t.pm) + '</div></div></div>';
    }

    // 易踩坑（进阶以上才展开）
    if (t.pitfalls && t.pitfalls.length && adapt.show.pitfalls) {
      html += '<div class="sec"><div class="sec-h"><span class="ico">⚠️</span>容易踩的坑</div><ul>' +
        t.pitfalls.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></div>';
    }

    html += mentorSupplementHTML(t);

    // 测验
    html += '<div class="divider"></div><h2>小测验</h2>' +
      '<p class="tiny" style="margin-top:-4px">每次只抽一道；答对后下次会换一种问法复测，选项数量和顺序不固定。</p>';
    const quiz = window.LearningQuiz.pick(t.id);
    if (quiz) {
      html += '<div class="quiz" data-question-id="' + esc(quiz.id) + '"><div class="quiz-q">' +
        (quiz.review ? '<span class="tag purple">变式复测</span> ' : '') + esc(quiz.prompt) + '</div>' +
        quiz.options.map(function (o, oi) {
          return '<button type="button" class="opt" data-opt="' + oi + '" data-answer-id="' + esc(o.id) + '"><span class="k">' + 'ABCDE'[oi] + '</span><span>' + esc(o.text) + '</span></button>';
        }).join('') + '<div class="explain" style="display:none"></div></div>';
    }

    // 反馈
    html += '<div class="feedback"><span class="lbl">这个概念现在懂了吗？</span>' +
      '<button class="btn sm" data-fb="cleared">😄 我懂了</button>' +
      '<button class="btn sm" data-fb="confused">😵 还是不懂</button></div>';

    // 今日计划内的上一项 / 下一项
    html += planNavHTML(t);

    // 知识关联地图
    html += knowledgeMapHTML(t);

    if (t.sourceRef) html += '<p class="kb-source">学习资料：' + esc(t.sourceRef) + ' · 已按产品应用重新整理。</p>';

    html += '<div style="height:40px"></div></div>';
    return html;
  }

  function mentorSupplementHTML(t) {
    const saved = window.Mentor.getSupplement(t.id);
    const p = window.Mentor.profile();
    const hint = p.topDifficulty[0] ? '最近常卡在「' + p.topDifficulty[0].label + '」；这次会换一个角度。'
      : '可以先读完标准讲解，再让导师结合你的学习记录换一种方式说明。';
    return '<section class="mentor-reteach"><div class="mentor-reteach-head"><div><span class="mentor-section-label">个性化讲解</span>' +
      '<h2>换个讲法</h2></div><span class="tiny">' + (saved ? '已保存 · 相同画像直接复用' : '根据当前学习画像') + '</span></div>' +
      '<div id="mentorSupplement">' + (saved ? mentorSupplementResultHTML(saved) : '<p class="muted">' + esc(hint) + '</p>' +
        '<button type="button" class="btn primary" data-supplement="1">按我的方式讲一遍</button>') + '</div></section>';
  }

  function mentorSupplementResultHTML(saved) {
    return '<div class="mentor-reteach-result"><b>' + esc(saved.title) + '</b><div>' + md(saved.text) + '</div></div>' +
      '<div class="mentor-reteach-actions"><span class="tiny">' + (saved.mode === 'model' ? '在线模型重讲' : '根据课程内容整理') +
      '</span><button type="button" class="btn sm ghost" data-supplement="force">重新生成</button></div>';
  }

  async function showSupplement(termId, force) {
    const box = $('#mentorSupplement');
    if (!box || !currentTerm || currentTerm.id !== termId) return;
    box.innerHTML = '<p class="muted" role="status">正在结合你的学习记录整理讲解…</p>';
    try {
      const result = await window.Mentor.supplement(termId, force);
      if (currentTerm && currentTerm.id === termId && $('#mentorSupplement')) {
        $('#mentorSupplement').innerHTML = mentorSupplementResultHTML(result);
      }
    } catch (e) {
      if (currentTerm && currentTerm.id === termId && $('#mentorSupplement')) {
        $('#mentorSupplement').innerHTML = '<p class="muted">暂时没能生成讲解，请稍后再试。</p>' +
          '<button type="button" class="btn" data-supplement="1">重试</button>';
      }
    }
  }

  /* ============================================================
     视图：设置
     ============================================================ */
  function viewSettings() {
    const cfg = window.LLM.getCfg();
    const pr = window.Mem.state.prefs;
    const learner = window.Mem.state.learnerProfile || {};
    const ev = (window.Mem.state.events || []).length;

    let html = '<div class="page"><h1>我的学习</h1>' + myTabs('settings') + '<h2>设置与记忆</h2>' +
      '<p class="lead">学习记录先保存在本机。开启加密同步后，电脑和手机可用同一个同步码接续学习。</p>';

    const cloud = window.CloudSync;
    html += '<h2>手机与电脑同步</h2><section class="card cloud-sync-card"><div class="cloud-sync-head"><div><b>加密同步</b>' +
      '<p class="tiny">题目记录、错因与复测计划在本机加密后存到本站云端；同步码只留在你的设备，模型 API Key 不同步。</p></div>' +
      '<span id="cloudStatus" class="tag ' + (cloud.status === 'synced' ? 'green' : cloud.status === 'error' ? 'red' : 'orange') + '">' +
      (cloud.status === 'synced' ? '已同步' : cloud.status === 'syncing' ? '同步中' : cloud.status === 'error' ? '同步失败' : '未连接') + '</span></div>';
    if (cloud.connected()) {
      html += '<div class="cloud-sync-meta">上次同步：' + (cloud.lastSync ? new Date(cloud.lastSync).toLocaleString('zh-CN') : '等待首次完成') +
        (cloud.lastError ? ' · ' + esc(cloud.lastError) : '') + '</div>' +
        '<div class="cloud-sync-actions"><button class="btn sm primary" id="cloudNow">立即同步</button>' +
        '<button class="btn sm" id="cloudReveal">显示配对码</button><button class="btn sm ghost" id="cloudDisconnect">断开此设备</button></div>' +
        '<div id="cloudRevealBox" class="cloud-reveal" hidden><label for="cloudSavedCode">在手机上打开同一网站，输入这个配对码</label>' +
        '<div><input id="cloudSavedCode" type="text" readonly autocomplete="off" value=""><button class="btn sm" id="cloudCopy">复制</button></div></div>';
    } else {
      html += '<div class="cloud-first-note" role="note"><b>首次连接，没有配对码？</b><p>配对码由站点所有者单独签发，不会自动显示在未连接的设备上。若另一台设备已连接，可在那里点击“显示配对码”；两台都未连接且没有保存过码时，需要重新签发。下方的示例文字不是配对码。</p></div>' +
        '<label class="cloud-label" for="cloudCode">配对码</label><div class="cloud-entry"><input id="cloudCode" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴完整的 APM1- 配对码"' +
        (cloud.support() ? '' : ' disabled') + '><button class="btn primary" id="cloudConnect"' +
        (cloud.support() ? '' : ' disabled') + '>连接并合并记录</button></div>' +
        '<p class="tiny">电脑和手机输入同一个配对码。已有本机记录会先合并再上传，不会直接覆盖。' +
        (cloud.support() ? '' : '请通过 HTTPS 公开站点打开。') + '</p>';
    }
    html += '<p id="cloudError" class="cloud-error" role="status">' + esc(cloud.lastError || '') + '</p>' +
      '<p class="tiny cloud-sync-warning">请妥善保管配对码；任何拿到它的人都可读取并改写这份学习记忆。断开只停止此设备同步，不删除云端数据。</p></section>';

    html += '<h2>你确认的学习画像</h2><div class="card learner-profile-form">' +
      '<p class="tiny">只记录与你学习有关的目标和节奏；自动归纳的错因是待验证线索，可在错题本核对。</p>' +
      '<div class="field"><label for="learnerGoal">学习目标</label><input id="learnerGoal" maxlength="80" value="' + escAttr(learner.goal || '') + '" placeholder="例如：独立交付一个 AI PM 作品"></div>' +
      '<div class="field"><label for="learnerBackground">目前背景</label><input id="learnerBackground" maxlength="80" value="' + escAttr(learner.background || '') + '" placeholder="例如：传统产品经理，刚开始学习 Agent"></div>' +
      '<div class="field"><label for="learnerMinutes">每天愿意投入的时间（分钟）</label><input id="learnerMinutes" type="number" min="0" max="240" value="' + (learner.dailyMinutes || '') + '" placeholder="例如：20"></div>' +
      '<button class="btn sm primary" id="saveLearnerProfile">保存学习画像</button></div>';

    /* ---------- 原有桌面文件同步保留 ---------- */
    const st = window.Store;
    const sup = st.support();
    const snaps = st.listSnapshots();
    html += '<h2>桌面文件同步（可选）</h2><div class="card">' +
      '<div class="sync-state">' +
      '<span class="sync-dot ' + (st.handle ? st.status : 'local') + '"></span>' +
      '<div style="flex:1;min-width:0">' +
      '<div style="font-size:13.5px;font-weight:500">' +
      (st.handle
        ? (st.status === 'error' ? '同步失败' : st.status === 'syncing' ? '正在同步…' : '已连接同步文件')
        : '仅保存在本机浏览器') + '</div>' +
      '<div class="tiny">' + (st.handle
        ? esc(st.fileName) + (st.lastSync ? ' · 上次同步 ' + timeAgo(st.lastSync) : '') +
        (st.lastError ? ' · <span style="color:var(--red)">' + esc(st.lastError) + '</span>' : '')
        : (sup.usable ? '连接一个文件后可跨设备同步' : esc(sup.reason || '当前环境不支持文件同步'))) + '</div>' +
      '</div></div>';

    html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">';
    if (sup.usable) {
      html += '<button class="btn primary sm" id="syncLink">' + (st.handle ? '更换同步文件' : '创建同步文件') + '</button>' +
        '<button class="btn sm" id="syncOpen">选择已有文件</button>';
      if (st.handle) {
        html += '<button class="btn sm" id="syncPull">从文件恢复</button>' +
          '<button class="btn sm" id="syncPush">立即上传</button>' +
          '<button class="btn sm" id="syncUnlink">断开同步</button>';
      }
    }
    html += '</div>';

    html += '<div class="hint-box">' +
      '<b>文件备份：</b>点「创建同步文件」，把它存进 <b>iCloud Drive / OneDrive / 坚果云 / Dropbox</b> 的文件夹。' +
      '之后每次学习都会自动写回这个文件；在另一台设备等网盘同步完成后打开本页，会自动把两边的记录合并起来。<br>' +
      '<span class="tiny">部分手机浏览器不支持文件访问 API，手机请优先使用上方加密同步。</span>' +
      '</div></div>';

    /* ---------- 快照与恢复 ---------- */
    html += '<h2>数据保护</h2><div class="card">' +
      '<div class="tiny" style="margin-bottom:8px">系统自动保留最近 ' + snaps.length + ' 份本地快照，写坏可回滚：</div>';
    if (!snaps.length) {
      html += '<div class="tiny">还没有快照，学一会儿就有了。</div>';
    } else {
      snaps.forEach(function (s) {
        html += '<div class="snap-row"><span>' + new Date(s.ts).toLocaleString('zh-CN') + '</span>' +
          '<span class="tiny">' + s.events + ' 条记录</span>' +
          '<button class="btn sm ghost" data-snap="' + esc(s.key) + '" style="margin-left:auto">回滚到这版</button></div>';
      });
    }
    html += '</div>';

    // LLM
    const deepseekCfg = /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(cfg.baseUrl);
    const legacyDeepSeekModel = deepseekCfg && /^(deepseek-chat|deepseek-reasoner)$/i.test(cfg.model);
    html += '<h2>大模型接入</h2>' +
      '<div class="card"><div class="field">' +
      '<div class="switch' + (cfg.enabled ? ' on' : '') + '" id="swEnable" role="switch" tabindex="0" aria-checked="' +
      (cfg.enabled ? 'true' : 'false') + '" aria-label="启用在线大模型"><div class="track"><i></i></div>' +
      '<div><div style="font-size:13.5px;font-weight:500">启用在线大模型</div>' +
      '<div class="desc">不开启也能用内置知识库讲解；开启后可让模型分析实战答案、解释错题并回答追问。</div></div></div></div>' +
      '<div class="field"><label for="cfgProvider">接入方式</label><select id="cfgProvider">' +
      '<option value="custom"' + (deepseekCfg ? '' : ' selected') + '>手动填写兼容接口</option>' +
      '<option value="deepseek"' + (deepseekCfg ? ' selected' : '') + '>DeepSeek 官方 API</option></select>' +
      '<div class="desc" id="cfgProviderHint">' + (deepseekCfg ? '选择 DeepSeek 后可一键填入官方地址和当前模型名；你的 Key 不会被覆盖。' :
        '支持 OpenAI 兼容的 Chat Completions 接口；选择 DeepSeek 可自动填入官方地址。') + '</div></div>' +
      '<div class="field"><label for="cfgUrl">API Base URL</label>' +
      '<input type="text" id="cfgUrl" autocomplete="url" spellcheck="false" aria-describedby="cfgUrlHint cfgUrlError" value="' + escAttr(cfg.baseUrl) + '" placeholder="https://api.deepseek.com">' +
      '<div class="desc" id="cfgUrlHint">DeepSeek 官方地址：<code>https://api.deepseek.com</code>，不要填完整的 <code>/chat/completions</code> 路径。' +
      '<a href="https://api-docs.deepseek.com/quick_start/agent_integrations/" target="_blank" rel="noopener noreferrer">官方文档 ↗</a></div><p class="cfg-field-error" id="cfgUrlError" role="alert"></p></div>' +
      '<div class="field"><label for="cfgKey">API Key</label><div class="cfg-key-entry"><input type="password" id="cfgKey" autocomplete="off" aria-describedby="cfgKeyHint cfgKeyError" value="' + escAttr(cfg.apiKey) + '" placeholder="在此粘贴你自己的 DeepSeek API Key">' +
      '<button type="button" class="btn sm" id="cfgToggleKey" aria-controls="cfgKey" aria-label="显示 API Key" aria-pressed="false">显示</button></div>' +
      '<div class="desc" id="cfgKeyHint">仅保存在当前浏览器，不会写进公开仓库；换域名或设备需重新填写。</div><p class="cfg-field-error" id="cfgKeyError" role="alert"></p></div>' +
      '<div class="field"><label for="cfgModel">模型名</label><input type="text" id="cfgModel" list="cfgDeepSeekModels" autocomplete="off" spellcheck="false" aria-describedby="cfgModelHint cfgModelError" value="' + escAttr(cfg.model) + '" placeholder="deepseek-flash">' +
      '<datalist id="cfgDeepSeekModels"><option value="deepseek-flash"><option value="deepseek-v4-pro"></datalist>' +
      '<div class="desc" id="cfgModelHint">DeepSeek 可选 <code>deepseek-flash</code> 或 <code>deepseek-v4-pro</code>；模型名也可以手动修改。</div>' +
      (legacyDeepSeekModel ? '<div class="cfg-legacy-note">当前模型名已过时，建议改用上面的现行名称后再测试。</div>' : '') +
      '<p class="cfg-field-error" id="cfgModelError" role="alert"></p></div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
      '<button class="btn primary sm" id="testConn">测试连接</button>' +
      '<button class="btn sm" id="saveCfg">保存</button>' +
      '<span class="tiny" id="cfgMsg" role="status" aria-live="polite"></span></div></div>';

    // 讲解偏好
    html += '<h2>讲解偏好</h2><div class="card">' +
      '<div class="field"><label>讲解风格</label><select id="prefStyle">' +
      opt('auto', '自动（由记忆决定）', pr.style) +
      opt('analogy', '类比优先', pr.style) +
      opt('example', '例子优先', pr.style) +
      opt('steps', '步骤拆解优先', pr.style) +
      '</select><div class="desc">这个偏好会写进 AI 的系统提示词里。</div></div>' +
      '<div class="field"><div class="switch' + (pr.autoSimple ? ' on' : '') + '" id="swAuto"><div class="track"><i></i></div>' +
      '<div><div style="font-size:13.5px;font-weight:500">自动小白模式</div>' +
      '<div class="desc">当检测到你在某类内容上反复卡住时，自动简化讲法。</div></div></div></div>' +
      '<button class="btn sm" id="savePref">保存偏好</button></div>';

    // 学习计划（课表进度 + 今天这份冻结的清单）
    const syS = window.Mem.syllabus();
    const plS = window.Mem.plan();
    const hist = Object.keys(window.Mem.state.planLog || {}).sort().reverse().slice(0, 7);
    html += '<h2>学习计划</h2><div class="card">' +
      '<div class="cat-nums" style="margin-bottom:12px;font-size:13px">' +
      '<span>课表进度 <b>' + syS.realNo + '/' + syS.realTotal + '</b> 课</span>' +
      '<span>计划覆盖 <b>' + syS.totalTerms + '</b> 个概念</span>' +
      '<span>预计还需 <b>' + syS.etaDays + '</b> 天</span>' +
      '<span>今日 <b>' + plS.doneCount + '/' + plS.total + '</b> 项</span></div>' +
      '<div class="tiny" style="margin-bottom:10px">' +
      '今天这份清单生成于 ' + (plS.items.length ? timeAgo(window.Mem.state.plan.genAt) : '—') +
      '，按天冻结保存 —— 第二天打开时，没做完的项目会自动顺延到新清单的最前面。' +
      '课表进度也一并写进记忆，换设备同步后会接着走，不用重学。</div>' +
      (hist.length
        ? '<div class="plan-hist">' + hist.map(function (d) {
          const l = window.Mem.state.planLog[d];
          const full = l.total > 0 && l.done >= l.total;
          return '<div class="ph-day' + (full ? ' full' : '') + '"><b>' + d + '</b><span>' +
            l.done + '/' + l.total + ' 项</span></div>';
        }).join('') + '</div>'
        : '') +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">' +
      '<button class="btn sm" data-route="plan">打开学习计划</button>' +
      '<button class="btn sm ghost" data-regen="1">按当前状态重排今天</button>' +
      '</div></div>';

    // 记忆
    const hp = window.Mem.habits();
    html += '<h2>记忆档案</h2><div class="card">' +
      '<div class="cat-nums" style="margin-bottom:12px;font-size:13px">' +
      '<span>学习记录 <b>' + ev + '</b> 条</span>' +
      '<span>累计时长 <b>' + hp.totalMin + '</b> 分钟</span>' +
      '<span>连续 <b>' + hp.streak + '</b> 天</span>' +
      '<span>已接触概念 <b>' + window.Mem.progress().started + '</b> 个</span>' +
      '<span>对话消息 <b>' + (window.Mem.state.chat || []).length + '</b> 条</span></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn sm" id="expMem">导出 JSON</button>' +
      '<button class="btn sm" id="impMem">导入 JSON</button>' +
      '<button class="btn sm" id="clearChat">清空对话</button>' +
      '<button class="btn sm" id="resetMem" style="color:var(--red);border-color:rgba(224,62,62,.35)">清空本机记忆</button>' +
      '</div>' +
      '<div class="field" style="margin-top:12px"><textarea id="memBox" rows="4" placeholder="导出的内容会显示在这里，也可以把 JSON 粘贴进来后点导入" style="font-size:12px"></textarea></div>' +
      '</div>';

    html += '<div class="divider"></div>' +
      '<div class="callout"><span class="emo">🔒</span><div class="ct"><b>关于隐私</b><br>' +
      '· 学习记录、练习答案、面试分数、对话历史和 API Key 保存在本机浏览器，可自行导出或清空。<br>' +
      '· 启用文件同步时，数据只写进你自己选的那个文件 —— 放哪个网盘由你决定。<br>' +
      '· 启用手机同步时，学习数据在浏览器内加密后写入本站 Netlify 存储；配对码是解密与写入凭据，请勿公开。模型 API Key 不参与同步。<br>' +
      '· 启用在线模型后，问题、当前概念、相关对话、学习画像摘要，以及你提交的实战练习答案会发送给你配置的模型厂商，用于回答、归纳、重讲和具体点评。<br>' +
      '· 可以导出、回滚或清空本机记忆；断开同步不会删除云端密文。</div></div>';

    return html + '</div>';
  }

  function opt(v, label, cur) {
    return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + label + '</option>';
  }

  /* ============================================================
     路由
     ============================================================ */
  function parseHash() {
    const h = (location.hash || '').replace(/^#\/?/, '');
    if (!h) return { route: 'home' };
    // term/xxx 与 term:xxx 都认（按钮上写的是冒号写法）
    const m = h.match(/^term[:\/](.+)$/);
    if (m) return { route: 'term', id: decodeURIComponent(m[1]) };
    const p = h.match(/^practice[:\/](.+)$/);
    if (p) return { route: 'practice-detail', id: decodeURIComponent(p[1]) };
    const kb = h.match(/^kb[:\/](.+)$/);
    if (kb) return { route: 'kb-topic', id: decodeURIComponent(kb[1]) };
    if (h.indexOf('dict') === 0) {
      const q = h.split('?q=')[1];
      return { route: 'dict', q: q ? decodeURIComponent(q) : '' };
    }
    return { route: h };
  }

  function render() {
    const r = parseHash();
    if (activeRoute === 'interview' && r.route !== 'interview') {
      window.Lab.abortInterview('exit');
    }
    activeRoute = r.route;
    // 记录上一个术语的停留时长
    if (currentTerm) {
      window.Mem.dwell(currentTerm.id, Date.now() - termEnterAt);
    }

    if (r.route === 'term') {
      currentTerm = T(r.id) || null;
      termEnterAt = Date.now();
      if (currentTerm) window.Mem.viewTerm(currentTerm.id, currentTerm.cat);
    } else {
      currentTerm = null;
    }

    let html = '';
    const titles = {
      home: '今日学习', learn: '今日学习', reinforce: '巩固复习', spaced: '到期复测', plan: '学习计划', path: '学习路径', dict: '术语词典',
      practice: '实战练习', 'practice-detail': '实战练习', 'daily-decomposition': '每日需求拆解训练', interview: '面试测评',
      kb: '专题知识库', 'kb-topic': '专题知识库',
      my: '我的学习', profile: '导师画像', review: '我的学习', wrongbook: '我的学习', mastery: '我的学习', settings: '我的学习'
    };
    try {
      if (r.route === 'term') html = viewTerm(r.id);
      else if (r.route === 'learn') html = viewLearn();
      else if (r.route === 'reinforce') html = viewReinforce();
      else if (r.route === 'spaced') html = viewSpaced();
      else if (r.route === 'plan') html = viewPlan();
      else if (r.route === 'path') html = viewPath();
      else if (r.route === 'kb') html = viewKnowledgeBase();
      else if (r.route === 'kb-topic') html = viewKnowledgeTopic(r.id);
      else if (r.route === 'dict') { searchQuery = r.q || ''; html = viewDict(); }
      else if (r.route === 'practice') html = viewPractice();
      else if (r.route === 'practice-detail') html = viewPracticeDetail(r.id);
      else if (r.route === 'daily-decomposition') html = viewDailyDecomposition();
      else if (r.route === 'interview') html = viewInterview();
      else if (r.route === 'review') html = viewReview();
      else if (r.route === 'wrongbook') html = viewWrongBook();
      else if (r.route === 'profile') html = viewMentorProfile();
      else if (r.route === 'mastery' || r.route === 'my') html = viewMastery();
      else if (r.route === 'settings') html = viewSettings();
      else html = viewHome();
    } catch (err) {
      console.error('渲染失败', err);
      html = '<div class="page"><h1>这一页出了点问题</h1>' +
        '<p class="lead">你的学习记忆没有受影响，数据仍安全保存在本机。</p>' +
        '<div class="callout red"><span class="emo">⚠️</span><div class="ct">' + esc(String(err && err.message || err)) + '</div></div>' +
        '<button class="btn" data-route="home">回到首页</button></div>';
    }

    content.innerHTML = html;
    if (chatHelp && !streaming) {
      const trigger = Array.from(content.querySelectorAll('[data-ai-help-kind]')).find(function (el) {
        return el.dataset.aiHelpKind === chatHelp.sourceKind && el.dataset.aiHelpId === chatHelp.id;
      });
      if (!trigger || chatHelp.route !== r.route) chatHelp = null;
      else {
        const fresh = helpContextFor(trigger);
        if (fresh) { fresh.sourceKind = trigger.dataset.aiHelpKind; chatHelp = fresh; }
      }
    }
    const hideGlobalAsk = ['term', 'kb-topic', 'learn', 'reinforce', 'spaced', 'practice-detail', 'daily-decomposition'].indexOf(r.route) >= 0 ||
      (r.route === 'interview' && !!content.querySelector('.assessment-card'));
    $('#toggleChat').hidden = hideGlobalAsk;
    if (hideGlobalAsk && !chatHelp && !$('#chat').classList.contains('hidden')) closeChat();
    content.scrollTop = 0;
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;

    // 面包屑
    if (r.route === 'term' && currentTerm) {
      crumb.innerHTML = '<span>术语词典</span><span class="sep">/</span><b>' + esc(currentTerm.name) + '</b>';
    } else if (r.route === 'practice-detail') {
      const p = window.Lab.exercise(r.id);
      crumb.innerHTML = '<span>实战练习</span><span class="sep">/</span><b>' + esc(p ? p.title : '练习') + '</b>';
    } else if (r.route === 'daily-decomposition') {
      crumb.innerHTML = '<span>实战练习</span><span class="sep">/</span><b>每日需求拆解训练</b>';
    } else if (r.route === 'kb-topic') {
      const k = window.KnowledgeBase.get(r.id);
      crumb.innerHTML = '<span>专题知识库</span><span class="sep">/</span><b>' + esc(k ? k.title : '专题') + '</b>';
    } else {
      crumb.innerHTML = '<b>' + (titles[r.route] || '今日学习') + '</b>';
    }

    // 侧栏高亮
    document.querySelectorAll('.nav-item').forEach(function (el) {
      el.classList.toggle('active', el.dataset.route === r.route ||
        (['learn', 'reinforce'].indexOf(r.route) >= 0 && el.dataset.route === 'home') ||
        (r.route === 'term' && el.dataset.route === 'path') ||
        (r.route === 'kb-topic' && el.dataset.route === 'kb') ||
        (['profile', 'review', 'wrongbook', 'mastery', 'settings', 'my', 'spaced'].indexOf(r.route) >= 0 && el.dataset.route === 'my') ||
        (['practice-detail', 'daily-decomposition'].indexOf(r.route) >= 0 && el.dataset.route === 'practice'));
    });
    document.querySelectorAll('.mobile-nav [data-route]').forEach(function (el) {
      el.classList.toggle('active', el.dataset.route === r.route ||
        (['learn', 'reinforce'].indexOf(r.route) >= 0 && el.dataset.route === 'home') ||
        (r.route === 'term' && el.dataset.route === 'path') ||
        (['kb', 'kb-topic'].indexOf(r.route) >= 0 && el.dataset.route === 'path') ||
        (['profile', 'review', 'wrongbook', 'mastery', 'settings', 'my', 'spaced'].indexOf(r.route) >= 0 && el.dataset.route === 'my') ||
        (['practice-detail', 'daily-decomposition'].indexOf(r.route) >= 0 && el.dataset.route === 'practice'));
    });
    document.querySelectorAll('.tree-item').forEach(function (el) {
      el.classList.toggle('active', r.route === 'term' && el.dataset.goto === 'term:' + r.id);
    });

    // 小白模式 body class
    if (r.route === 'term' && currentTerm) {
      const a = window.Mem.adaptFor(currentTerm);
      document.body.classList.toggle('simple-mode', !!a.simple);
    } else {
      document.body.classList.remove('simple-mode');
    }

    renderSidebar();
    updateChatCtx();
    a11yPass();
    if (r.route === 'dict') {
      const inp = $('#dictSearch');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
    if (r.route === 'settings') bindSettings();
    if (r.route === 'kb') requestAnimationFrame(function () {
      const map = document.querySelector('.kb-overview-map-scroll');
      if (map) map.scrollLeft = Math.max(0, (map.scrollWidth - map.clientWidth) / 2);
    });
  }

  /** 统一跳转：把 term:xxx 规范成 term/xxx；目标没变时也要刷一次（否则点了像没反应） */
  function go(hash) {
    if (!hash) return;
    let h = String(hash).replace(/^#\/?/, '');
    h = h.replace(/^term:/, 'term/');
    const target = '#' + h;
    if (location.hash === target) { render(); return; }
    location.hash = h;
  }

  /** 让可点击的 div 也能被键盘访问 */
  function a11yPass() {
    document.querySelectorAll('.nav-item,[data-goto],.chip,.rec,.term-row,.dict-row,.heat-cell').forEach(function (el) {
      if (el.tagName === 'BUTTON' || el.tagName === 'A') return;
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest && e.target.closest('[role=button]');
    if (!el || el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
    e.preventDefault();
    if (typeof el.click === 'function') el.click();
    else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });

  /* ============================================================
     交互（事件委托）
     ============================================================ */
  document.addEventListener('click', function (e) {
    const el = e.target.closest('[data-goto],[data-route],[data-fb],[data-ai-help-kind],[data-opt],[data-stage],[data-regen],' +
      '[data-practice-begin],[data-practice-step-next],[data-practice-continue],[data-practice-direct],[data-practice-rebreak],[data-practice-use-rewrite],[data-practice-save],[data-practice-submit],[data-practice-revise],[data-practice-analyze],[data-practice-choice],[data-practice-rate],[data-daily-start],[data-daily-submit],[data-daily-retry],[data-daily-resubmit],[data-daily-review-submit],[data-daily-review-retry],[data-daily-review-resubmit],[data-daily-optional-skill],[data-daily-optional-start],[data-daily-optional-next],[data-daily-optional-reset],[data-daily-optional-exit],[data-assess-start],[data-assess-answer],' +
      '[data-assess-next],[data-assess-open-submit],[data-assess-open-score],[data-learn-start],[data-learn-answer],[data-learn-next],[data-review-start],[data-review-answer],[data-review-next],[data-spaced-start],[data-spaced-answer],[data-spaced-next],[data-plan-day],[data-kb-answer],[data-kb-pan],[data-kb-center],[data-supplement],[data-memory-mark],[data-wrong-practice]');
    if (!el) return;

    if (el.dataset.aiHelpKind) { void openContextHelp(el); return; }

    if (el.dataset.memoryMark) {
      const id = el.dataset.memoryTerm || (currentTerm && currentTerm.id);
      const result = window.LearnerMemory.mark(id, el.dataset.memoryMark);
      if (result) { render(); toast(result.value === 'mastered' ? '已记录自评掌握，仍会安排跨日验证' : '已标记未掌握，并加入复测'); }
      return;
    }
    if (el.dataset.wrongPractice) {
      const ongoing = window.LearningQuiz.practice();
      if (ongoing && !ongoing.completedAt && !ongoing.focusIds.includes(el.dataset.wrongPractice) &&
          !confirm('当前有尚未完成的巩固练习。开始新练习会替换本轮，继续吗？')) return;
      window.LearningQuiz.startPractice([el.dataset.wrongPractice]);
      go('reinforce');
      return;
    }

    if (el.dataset.supplement !== undefined && currentTerm) {
      void showSupplement(currentTerm.id, el.dataset.supplement === 'force');
      return;
    }

    if (el.dataset.dailyStart !== undefined) {
      window.DailyDecomposition.start();
      render();
      return;
    }
    if (el.dataset.dailySubmit !== undefined) {
      if (!practiceModelReady()) { toast('请先在「我的学习 → 设置与记忆」启用并保存在线模型'); return; }
      const day = Number(el.dataset.dailySubmit);
      const fields = Array.from(document.querySelectorAll('[data-daily-field]')).map(function (input) { return input.value; });
      window.DailyDecomposition.saveFields(day, fields);
      const result = window.DailyDecomposition.submit(day, fields);
      if (result.error) { toast(result.error); return; }
      render();
      void analyzeDailyDecomposition(day, result.submissionId, result.answer);
      return;
    }
    if (el.dataset.dailyRetry !== undefined) {
      if (!practiceModelReady()) { toast('请先在设置中启用并配置在线模型'); return; }
      const day = Number(el.dataset.dailyRetry), rec = window.DailyDecomposition.record(day, false);
      if (!rec || !rec.submissionId || !rec.submittedAnswer) { toast('请先提交本题拆解'); return; }
      render();
      void analyzeDailyDecomposition(day, rec.submissionId, rec.submittedAnswer);
      return;
    }
    if (el.dataset.dailyResubmit !== undefined) {
      if (!practiceModelReady()) { toast('请先在设置中启用并配置在线模型'); return; }
      const day = Number(el.dataset.dailyResubmit), answer = $('#dailyRevisionAnswer');
      const result = window.DailyDecomposition.submit(day, answer ? answer.value : '');
      if (result.error) { toast(result.error); return; }
      render();
      void analyzeDailyDecomposition(day, result.submissionId, result.answer);
      return;
    }
    if (el.dataset.dailyOptionalSkill) {
      optionalPracticeSkill = el.dataset.dailyOptionalSkill;
      optionalPracticeFocus = true;
      render(); return;
    }
    if (el.dataset.dailyOptionalStart || el.dataset.dailyOptionalNext) {
      const choice = (el.dataset.dailyOptionalStart || el.dataset.dailyOptionalNext).split(':');
      const run = window.DailyDecomposition.startOptional(choice[0], Number(choice[1]));
      if (!run) { toast('暂时无法生成这道变式题'); return; }
      optionalPracticeSkill = choice[0]; optionalPracticeFocus = true; render(); return;
    }
    if (el.dataset.dailyOptionalReset !== undefined) {
      window.DailyDecomposition.clearOptional();
      optionalPracticeFocus = true;
      render(); return;
    }
    if (el.dataset.dailyOptionalExit !== undefined) {
      optionalPracticeFocus = false;
      render(); return;
    }
    if (el.dataset.dailyReviewSubmit) {
      if (!practiceModelReady()) { toast('请先在「我的学习 → 设置与记忆」启用并保存在线模型'); return; }
      const id = el.dataset.dailyReviewSubmit, card = el.closest('[data-review-run]');
      const fields = Array.from(card ? card.querySelectorAll('[data-daily-review-field]') : []).map(function (input) { return input.value; });
      window.DailyDecomposition.saveReviewFields(id, fields);
      const result = window.DailyDecomposition.submitReview(id, fields);
      if (result.error) { toast(result.error); return; }
      render();
      const run = window.DailyDecomposition.reviewRun(id);
      void analyzeDailyDecomposition(run.day, result.submissionId, result.answer, 'review', id);
      return;
    }
    if (el.dataset.dailyReviewRetry) {
      if (!practiceModelReady()) { toast('请先在设置中启用并配置在线模型'); return; }
      const id = el.dataset.dailyReviewRetry, run = window.DailyDecomposition.reviewRun(id);
      if (!run || !run.submissionId || !run.submittedAnswer) { toast('请先提交这道复习题'); return; }
      render();
      void analyzeDailyDecomposition(run.day, run.submissionId, run.submittedAnswer, 'review', id);
      return;
    }
    if (el.dataset.dailyReviewResubmit) {
      if (!practiceModelReady()) { toast('请先在设置中启用并配置在线模型'); return; }
      const id = el.dataset.dailyReviewResubmit, run = window.DailyDecomposition.reviewRun(id);
      const answer = el.closest('[data-review-run]')?.querySelector('.daily-review-revision-answer');
      if (!run) return;
      const result = window.DailyDecomposition.submitReview(id, answer ? answer.value : '');
      if (result.error) { toast(result.error); return; }
      render();
      void analyzeDailyDecomposition(run.day, result.submissionId, result.answer, 'review', id);
      return;
    }

    if (el.dataset.kbPan !== undefined || el.dataset.kbCenter !== undefined) {
      const map = document.querySelector('.kb-overview-map-scroll');
      if (!map) return;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const target = el.dataset.kbCenter !== undefined
        ? (map.scrollWidth - map.clientWidth) / 2
        : map.scrollLeft + Number(el.dataset.kbPan) * Math.max(320, map.clientWidth * 0.75);
      map.scrollTo({ left: Math.max(0, target), behavior: reduce ? 'auto' : 'smooth' });
      return;
    }

    if (el.dataset.kbAnswer !== undefined) {
      const box = el.closest('.kb-check');
      if (!box || box.dataset.done) return;
      box.dataset.done = '1';
      box.dataset.selectedOptionId = el.dataset.kbAnswer;
      const ok = el.dataset.kbAnswer === box.dataset.correct;
      box.querySelectorAll('[data-kb-answer]').forEach(function (button) {
        button.disabled = true;
        if (button.dataset.kbAnswer === box.dataset.correct) button.classList.add('correct');
        else if (button === el) button.classList.add('wrong');
      });
      const x = window.KnowledgeBase.get(parseHash().id);
      const explain = box.querySelector('.kb-check-explain');
      explain.hidden = false;
      const reviews = Array.from(box.querySelectorAll('[data-kb-answer]')).map(function (button) {
        return { id: button.dataset.kbAnswer, text: button.dataset.answerText, reason: button.dataset.answerReason,
          correct: button.dataset.kbAnswer === box.dataset.correct, selected: button === el };
      });
      const right = reviews.find(function (o) { return o.correct; });
      explain.innerHTML = answerExplanationHTML({ correct: ok, selectedOptionText: el.dataset.answerText, correctOptionText: right.text,
        selectedReason: el.dataset.answerReason, explanation: right.reason, optionReviews: reviews,
        teaching: { name: x.title, summary: x.summary, steps: x.keyPoints, scenario: x.application, memory: x.keyPoints[0] } }) +
        aiHelpRow('kb-question', x.id, '', true, el.dataset.kbAnswer);
      return;
    }

    if (el.dataset.practiceBegin) {
      window.Lab.startPractice(el.dataset.practiceBegin);
      render();
      return;
    }
    if (el.dataset.practiceStepNext !== undefined) {
      const box = el.closest('.practice-breakdown');
      if (!box) return;
      const notes = practiceBreakdownNotes(box);
      window.Lab.savePracticeBreakdown(box.dataset.practiceBreakdownId, notes);
      const next = Number(el.dataset.practiceStepNext) + 1;
      const steps = Array.from(box.querySelectorAll('.practice-breakdown-step'));
      if (next < steps.length) {
        steps.forEach(function (step, index) { step.open = index === next; });
        steps[next].scrollIntoView({ behavior: 'smooth', block: 'start' });
        steps[next].querySelector('textarea')?.focus({ preventScroll: true });
      } else {
        window.Lab.continuePractice(box.dataset.practiceBreakdownId, notes);
        render();
      }
      return;
    }
    if (el.dataset.practiceContinue || el.dataset.practiceDirect) {
      const id = el.dataset.practiceContinue || el.dataset.practiceDirect;
      const notes = practiceBreakdownNotes(document.querySelector('.practice-breakdown'));
      window.Lab.continuePractice(id, notes);
      render();
      return;
    }
    if (el.dataset.practiceRebreak) {
      window.Lab.revisitBreakdown(el.dataset.practiceRebreak);
      render();
      return;
    }
    if (el.dataset.practiceUseRewrite) {
      const id = el.dataset.practiceUseRewrite;
      const rec = window.Lab.practiceRec(id);
      if (!rec.analysis || rec.analysis.submissionId !== rec.submissionId || !rec.analysis.revisedAnswer) return;
      window.Lab.revisePractice(id, rec.analysis.revisedAnswer);
      render(); toast('AI 修改稿已带入编辑器，请核对并改成你的方案');
      return;
    }
    if (el.dataset.practiceSave) {
      const answer = $('#practiceAnswer');
      window.Lab.savePractice(el.dataset.practiceSave, answer ? answer.value : '');
      renderSidebar();
      toast('练习答案已保存在当前浏览器');
      return;
    }
    if (el.dataset.practiceSubmit) {
      if (!practiceModelReady()) { toast('请先在「设置与记忆」启用并保存在线模型'); return; }
      const answer = $('#practiceAnswer');
      const result = window.Lab.submitPractice(el.dataset.practiceSubmit, answer ? answer.value : '');
      if (result.error) { toast(result.error); return; }
      void analyzeSubmittedPractice(el.dataset.practiceSubmit, result.submissionId, result.answer);
      renderSidebar();
      render();
      return;
    }
    if (el.dataset.practiceRevise) {
      window.Lab.revisePractice(el.dataset.practiceRevise);
      render();
      return;
    }
    if (el.dataset.practiceAnalyze) {
      const r = window.Lab.practiceRec(el.dataset.practiceAnalyze);
      if (!practiceModelReady()) { toast('请先在设置中启用并配置在线模型'); return; }
      if (!r.submissionId || !r.submittedAnswer) { toast('请修改答案并重新提交'); return; }
      void analyzeSubmittedPractice(el.dataset.practiceAnalyze, r.submissionId, r.submittedAnswer);
      toast('正在重新获取具体点评…');
      return;
    }
    if (el.dataset.practiceChoice !== undefined) {
      window.Lab.answerPractice(el.dataset.practiceId, Number(el.dataset.practiceChoice));
      render();
      return;
    }
    if (el.dataset.practiceRate !== undefined) {
      window.Lab.ratePractice(el.dataset.practiceId, Number(el.dataset.practiceRate));
      render();
      toast('自评已记录');
      return;
    }
    if (el.dataset.assessStart) {
      window.Lab.startInterview();
      go('interview');
      return;
    }
    if (el.dataset.assessAnswer !== undefined) {
      window.Lab.answerInterview(el.dataset.assessAnswer);
      render();
      return;
    }
    if (el.dataset.assessNext) {
      window.Lab.nextInterview();
      render(); return;
    }
    if (el.dataset.assessOpenSubmit) {
      const input = $('#assessmentOpenAnswer');
      const res = window.Lab.submitOpenAnswer(input ? input.value : '');
      if (res && res.error) { toast(res.error); return; }
      render(); return;
    }
    if (el.dataset.assessOpenScore) {
      const selected = Array.from(document.querySelectorAll('.assessment-rubric input:checked')).map(function (x) { return x.value; });
      window.Lab.scoreOpenAnswer(selected);
      render(); return;
    }
    if (el.dataset.learnStart) {
      const ids = [];
      window.Mem.plan().items.filter(function (it) { return !it.done && it.termId; }).forEach(function (it) {
        if (ids.indexOf(it.termId) < 0) ids.push(it.termId);
      });
      window.LearningQuiz.startDaily(ids);
      go('learn'); return;
    }
    if (el.dataset.learnAnswer !== undefined) {
      window.LearningQuiz.answerDaily(el.dataset.learnAnswer);
      render(); return;
    }
    if (el.dataset.learnNext) {
      window.LearningQuiz.nextDaily();
      render(); return;
    }
    if (el.dataset.reviewStart) {
      const ongoing = window.LearningQuiz.practice();
      const daily = window.LearningQuiz.daily();
      if (ongoing && !ongoing.completedAt && daily && ongoing.date === daily.date) { go('reinforce'); return; }
      const dailyWrong = daily && daily.result ? Array.from(new Set(daily.responses.filter(function (r) { return !r.correct; }).map(function (r) { return r.termId; }))) : [];
      const base = parseHash().route === 'spaced' ? window.LearningQuiz.spaced() : daily;
      const baseWrong = (base && base.responses || []).filter(function (r) { return !r.correct; }).map(function (r) { return r.termId; });
      const ids = dailyWrong.length ? dailyWrong : baseWrong.length ? baseWrong :
        (base && base.focusIds || (base && base.questions || []).map(function (q) { return q.termId; }));
      if (!ids.length) { toast('当前没有需要巩固的知识点'); return; }
      window.LearningQuiz.startPractice(ids, { sourceDailyDate: dailyWrong.length ? daily.date : '' });
      go('reinforce'); return;
    }
    if (el.dataset.reviewAnswer !== undefined) {
      window.LearningQuiz.answerPractice(el.dataset.reviewAnswer);
      render(); return;
    }
    if (el.dataset.reviewNext) {
      window.LearningQuiz.nextPractice();
      render(); return;
    }
    if (el.dataset.spacedStart) {
      if (window.LearningQuiz.startSpaced()) go('spaced');
      else toast('暂时没有到期知识点，学完新内容后会自动安排');
      return;
    }
    if (el.dataset.spacedAnswer !== undefined) {
      window.LearningQuiz.answerSpaced(el.dataset.spacedAnswer);
      render(); return;
    }
    if (el.dataset.spacedNext) {
      window.LearningQuiz.nextSpaced();
      render(); return;
    }
    if (el.dataset.planDay) {
      window.Lab.togglePlanDay(Number(el.dataset.planDay));
      render();
      return;
    }
    if (el.dataset.regen) {
      window.Mem.regenPlan();
      render();
      toast('已按当前状态重新安排今天的清单');
      return;
    }

    if (el.dataset.route) { go(el.dataset.route); return; }
    if (el.dataset.goto) { go(el.dataset.goto); return; }
    if (el.dataset.stage) { go('path'); setTimeout(function () {
      const n = document.getElementById('stage-' + el.dataset.stage);
      if (n) { n.open = true; n.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    }, 60); return; }

    if (el.dataset.fb && currentTerm) {
      const kind = el.dataset.fb;
      if (kind === 'cleared') {
        window.Mem.cleared(currentTerm.id, currentTerm.cat, 'button');
        window.LearnerMemory.mark(currentTerm.id, 'mastered');
        toast('已记录自评掌握；长期掌握仍需跨日复测确认');
      }
      else {
        window.Mem.confused(currentTerm.id, currentTerm.cat, 'button');
        window.LearnerMemory.mark(currentTerm.id, 'not_yet');
        window.Mentor.record(currentTerm.id, { difficulty: [], style_worked: [], understood: 'no', note: '主动标记这个概念仍没弄懂' }, 'button');
        if (!window.Mentor.getSupplement(currentTerm.id)) void showSupplement(currentTerm.id, false);
        toast('已记录：你对这个概念还有困难，我会多提醒你复习 📌');
      }
      checkPlanDone(currentTerm.id);
      updatePlanUI();
      const statusEl = document.querySelector('.term-memory-status');
      if (statusEl) statusEl.firstChild.textContent = '长期状态：' + window.LearnerMemory.status(currentTerm.id).label + ' · ';
      return;
    }

    if (el.dataset.opt !== undefined && currentTerm) {
      const quizEl = el.closest('.quiz');
      if (quizEl.dataset.done) return;
      const result = window.LearningQuiz.answer(currentTerm.id, quizEl.dataset.questionId, el.dataset.answerId);
      if (!result) return;
      const ok = result.correct;
      quizEl.dataset.done = '1';
      quizEl.dataset.selectedOptionId = el.dataset.answerId;
      quizEl.querySelectorAll('.opt').forEach(function (o) {
        o.classList.add('disabled');
        if (o.dataset.answerId === result.correctOptionId) o.classList.add('correct');
        else if (o === el) o.classList.add('wrong');
      });
      const ex = quizEl.querySelector('.explain');
      ex.style.display = 'block';
      ex.innerHTML = answerExplanationHTML(result) + aiHelpRow('learning', quizEl.dataset.questionId, currentTerm.id, true, el.dataset.answerId);
      window.Mem.quiz(currentTerm.id, currentTerm.cat, ok);
      checkPlanDone(currentTerm.id);
      updatePlanUI();
    }
  });

  /* ---------- 全局搜索 ---------- */
  $('#globalSearch').addEventListener('input', function (e) {
    const v = e.target.value;
    if (location.hash.indexOf('#dict') !== 0) go('dict?q=' + encodeURIComponent(v));
    else { searchQuery = v; const pos = content.scrollTop; content.innerHTML = viewDict(); content.scrollTop = pos;
      const inp = $('#dictSearch'); if (inp) { inp.focus(); inp.setSelectionRange(v.length, v.length); } }
  });
  document.addEventListener('input', function (e) {
    if (e.target.dataset.dailyReviewField !== undefined) {
      const box = e.target.closest('[data-daily-review-id]');
      if (!box) return;
      const id = box.dataset.dailyReviewId;
      const fields = Array.from(box.querySelectorAll('[data-daily-review-field]')).map(function (input) { return input.value; });
      clearTimeout(dailyDecompositionSaveTimer);
      const status = box.closest('[data-review-run]')?.querySelector('.daily-review-save-status');
      if (status) status.textContent = '正在保存复习答案…';
      dailyDecompositionSaveTimer = setTimeout(function () {
        window.DailyDecomposition.saveReviewFields(id, fields);
        const saved = document.querySelector('[data-review-run="' + id + '"] .daily-review-save-status');
        if (saved) saved.textContent = '复习答案已自动保存。';
      }, 300);
      return;
    }
    if (e.target.dataset.dailyField !== undefined) {
      const page = e.target.closest('.daily-decomp-task');
      if (!page) return;
      const day = Number(page.querySelector('[data-daily-submit]')?.dataset.dailySubmit);
      const fields = Array.from(page.querySelectorAll('[data-daily-field]')).map(function (input) { return input.value; });
      clearTimeout(dailyDecompositionSaveTimer);
      const status = $('#dailyDecompSaveStatus');
      if (status) status.textContent = '正在保存拆解草稿…';
      dailyDecompositionSaveTimer = setTimeout(function () {
        window.DailyDecomposition.saveFields(day, fields);
        const saved = $('#dailyDecompSaveStatus');
        if (saved) saved.textContent = '拆解草稿已自动保存。';
      }, 300);
      return;
    }
    if (e.target.dataset.practiceBreakdownIndex !== undefined) {
      const box = e.target.closest('.practice-breakdown');
      if (box) {
        const id = box.dataset.practiceBreakdownId;
        const notes = practiceBreakdownNotes(box);
        clearTimeout(practiceBreakdownSaveTimer);
        const status = $('#practiceBreakdownSaveStatus');
        if (status) status.textContent = '正在保存拆解笔记…';
        practiceBreakdownSaveTimer = setTimeout(function () {
          window.Lab.savePracticeBreakdown(id, notes);
          const saved = $('#practiceBreakdownSaveStatus');
          if (saved) saved.textContent = '拆解笔记已自动保存。';
        }, 300);
      }
      return;
    }
    if (e.target.id === 'dictSearch') {
      searchQuery = e.target.value;
      const pos = content.scrollTop;
      content.innerHTML = viewDict();
      content.scrollTop = pos;
      const inp = $('#dictSearch');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      $('#globalSearch').value = searchQuery;
    }
  });

  /* ---------- 设置页绑定 ---------- */
  function bindSettings() {
    const sw = $('#swEnable');
    sw.onclick = function () {
      sw.classList.toggle('on');
      sw.setAttribute('aria-checked', sw.classList.contains('on') ? 'true' : 'false');
    };
    sw.onkeydown = function (event) {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); sw.click(); }
    };
    const swA = $('#swAuto');
    swA.onclick = function () { swA.classList.toggle('on'); };

    /* ---- 记忆存储与同步 ---- */
    const bind = function (id, fn) { const el = document.getElementById(id); if (el) el.onclick = fn; };

    bind('cloudConnect', async function () {
      const button = $('#cloudConnect'), message = $('#cloudError');
      if (!$('#cloudCode').value.trim()) {
        message.textContent = '这里需要实际配对码；输入框里的示例不是配对码。请使用单独签发的完整编码。';
        $('#cloudCode').focus();
        return;
      }
      button.disabled = true; message.textContent = '正在加密并合并记录…';
      try {
        await window.CloudSync.connect($('#cloudCode').value);
        renderSidebar(); render(); toast('手机同步已连接，学习记录已加密合并');
      } catch (error) {
        message.textContent = error && error.message || '连接失败';
        button.disabled = false;
      }
    });
    bind('cloudNow', async function () {
      const ok = await window.CloudSync.sync();
      if (ok) { renderSidebar(); render(); toast('已合并电脑与手机的学习记录'); }
      else $('#cloudError').textContent = window.CloudSync.lastError || '暂时无法同步';
    });
    bind('cloudReveal', function () {
      const box = $('#cloudRevealBox');
      box.hidden = !box.hidden;
      $('#cloudSavedCode').value = box.hidden ? '' : window.CloudSync.code();
      this.textContent = box.hidden ? '显示配对码' : '隐藏配对码';
    });
    bind('cloudCopy', async function () {
      try { await navigator.clipboard.writeText(window.CloudSync.code()); toast('配对码已复制，请只发到自己的设备'); }
      catch (error) { $('#cloudSavedCode').select(); toast('复制不可用，请手动复制输入框中的配对码'); }
    });
    bind('cloudDisconnect', function () {
      if (!confirm('断开后本机记录仍保留，但不再自动同步。请确认你已保存配对码，继续吗？')) return;
      window.CloudSync.disconnect(); render(); toast('已断开此设备，云端记录未删除');
    });
    bind('saveLearnerProfile', function () {
      window.Mem.setLearnerProfile({ goal: $('#learnerGoal').value, background: $('#learnerBackground').value,
        dailyMinutes: $('#learnerMinutes').value });
      toast('学习目标与节奏已保存，可在手机同步');
    });

    bind('syncLink', async function () {
      try {
        await window.Store.link(true);
        toast('已连接同步文件：' + window.Store.fileName);
        render();
      } catch (e) { toast('连接失败：' + (e.message || e)); }
    });
    bind('syncOpen', async function () {
      try {
        await window.Store.link(false);
        toast('已连接到已有文件：' + window.Store.fileName);
        render();
      } catch (e) { toast('连接失败：' + (e.message || e)); }
    });
    bind('syncPull', async function () {
      const ok = await window.Store.pull();
      toast(ok ? '已从文件合并最新记录' : '文件里没有可合并的数据');
      render();
    });
    bind('syncPush', async function () {
      const ok = await window.Store.push(true);
      toast(ok ? '已上传' : '上传失败：' + window.Store.lastError);
      render();
    });
    bind('syncUnlink', async function () {
      await window.Store.unlink();
      toast('已断开同步，数据仍保留在本机');
      render();
    });
    document.querySelectorAll('[data-snap]').forEach(function (b) {
      b.onclick = function () {
        if (!confirm('回滚到这份快照？当前的进度会被覆盖。')) return;
        if (window.Store.restoreSnapshot(b.dataset.snap)) { window.Mem.save(); render(); toast('已回滚'); }
      };
    });

    $('#savePref').onclick = function () {
      window.Mem.setPref('style', $('#prefStyle').value);
      window.Mem.setPref('autoSimple', swA.classList.contains('on'));
      toast('讲解偏好已保存');
    };

    const providerInput = $('#cfgProvider');
    const configInputs = { cfgUrl: $('#cfgUrl'), cfgKey: $('#cfgKey'), cfgModel: $('#cfgModel') };
    $('#cfgToggleKey').onclick = function () {
      const shown = configInputs.cfgKey.type === 'password';
      configInputs.cfgKey.type = shown ? 'text' : 'password';
      this.textContent = shown ? '隐藏' : '显示';
      this.setAttribute('aria-pressed', shown ? 'true' : 'false');
      this.setAttribute('aria-label', shown ? '隐藏 API Key' : '显示 API Key');
    };
    function configIssue(id, requireComplete) {
      const value = configInputs[id].value.trim();
      if (!requireComplete && !value) return '';
      if (id === 'cfgKey') return requireComplete && !value ? '请输入你自己的 API Key。' : '';
      if (id === 'cfgModel') {
        if (requireComplete && !value) return '请输入模型名。';
        if (providerInput.value === 'deepseek' && /^(deepseek-chat|deepseek-reasoner)$/i.test(value))
          return '这个旧模型名已停用，请改用 deepseek-flash 或 deepseek-v4-pro。';
        return '';
      }
      if (!value) return requireComplete ? '请输入 API Base URL。' : '';
      let url;
      try { url = new URL(value); } catch (error) { return '请输入完整的 API 地址，例如 https://api.deepseek.com。'; }
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return 'API 地址需使用 HTTPS；仅本机服务可用 HTTP。';
      if (url.username || url.password || url.search || url.hash) return 'Base URL 不应包含账号、密钥、查询参数或锚点。';
      if (/\/chat\/completions\/?$/.test(url.pathname)) return '这里只填 Base URL，不要加 /chat/completions。';
      if (providerInput.value === 'deepseek' && (url.origin !== 'https://api.deepseek.com' || url.pathname !== '/'))
        return 'DeepSeek 官方 Base URL 应为 https://api.deepseek.com。';
      return '';
    }
    function showConfigIssue(id, issue) {
      $('#' + id + 'Error').textContent = issue;
      if (issue) configInputs[id].setAttribute('aria-invalid', 'true');
      else configInputs[id].removeAttribute('aria-invalid');
    }
    function readModelConfig(requireComplete) {
      let firstInvalid = null;
      ['cfgUrl', 'cfgKey', 'cfgModel'].forEach(function (id) {
        const issue = configIssue(id, requireComplete);
        showConfigIssue(id, issue);
        if (issue && !firstInvalid) firstInvalid = configInputs[id];
      });
      if (firstInvalid) { firstInvalid.focus(); return null; }
      return { enabled: sw.classList.contains('on'), baseUrl: $('#cfgUrl').value.trim().replace(/\/+$/, ''),
        apiKey: $('#cfgKey').value.trim(), model: $('#cfgModel').value.trim() };
    }
    providerInput.onchange = function () {
      if (this.value === 'deepseek') {
        $('#cfgUrl').value = 'https://api.deepseek.com';
        $('#cfgModel').value = 'deepseek-flash';
        $('#cfgProviderHint').textContent = '已填入 DeepSeek 官方地址和当前 Flash 模型；也可改为 deepseek-v4-pro。请确认输入的是 DeepSeek API Key。';
      } else $('#cfgProviderHint').textContent = '手动填写供应商的 OpenAI 兼容 Base URL、API Key 和模型名。';
      ['cfgUrl', 'cfgKey', 'cfgModel'].forEach(function (id) { showConfigIssue(id, ''); });
      $('#cfgMsg').textContent = '请测试连接后保存。';
    };
    ['cfgUrl', 'cfgKey', 'cfgModel'].forEach(function (id) {
      configInputs[id].onblur = function () { showConfigIssue(id, configIssue(id, sw.classList.contains('on'))); };
    });
    $('#saveCfg').onclick = function () {
      const config = readModelConfig(sw.classList.contains('on'));
      if (!config) { $('#cfgMsg').textContent = '配置尚未保存，请修正标出的字段。'; return; }
      window.LLM.setCfg(config);
      $('#cfgMsg').textContent = '已保存到当前浏览器';
      updateModePill();
      toast('模型配置已保存到本地');
    };

    $('#testConn').onclick = async function () {
      const config = readModelConfig(true);
      const msg = $('#cfgMsg');
      if (!config) { msg.textContent = '请先修正标出的字段。'; return; }
      const button = $('#testConn');
      button.disabled = true; msg.textContent = '正在测试模型响应…';
      const body = { model: config.model, messages: [{ role: 'user', content: '请只回复“连接正常”。' }],
        max_tokens: 32, stream: false };
      if (/^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(config.baseUrl)) body.thinking = { type: 'disabled' };
      const controller = new AbortController();
      const timer = setTimeout(function () { controller.abort(); }, 30000);
      try {
        const resp = await fetch(config.baseUrl + '/chat/completions', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + config.apiKey },
          body: JSON.stringify(body)
        });
        if (!resp.ok) { msg.textContent = '连接失败：HTTP ' + resp.status + (resp.status === 401 ? '，请核对 API Key。' : '，请核对地址、模型名或账户额度。'); return; }
        const data = await resp.json();
        const reply = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        msg.textContent = typeof reply === 'string' && reply.trim() ?
          (sw.classList.contains('on') ? '连接成功，点击“保存”后即可用于实战练习。' : '连接成功；请开启上方开关并点击“保存”。') :
          '接口已响应，但没有返回可读内容；请检查模型名或重试。';
      } catch (err) {
        msg.textContent = err && err.name === 'AbortError' ? '连接测试超时，请稍后重试。' :
          '连接失败：浏览器无法读取接口响应，请检查网络、API 地址及跨域权限。';
      } finally { clearTimeout(timer); button.disabled = false; }
    };

    $('#expMem').onclick = function () { $('#memBox').value = window.Mem.exportJSON(); toast('已导出到下方文本框'); };
    $('#impMem').onclick = function () {
      if (window.Mem.importJSON($('#memBox').value)) { toast('导入成功'); renderSidebar(); render(); }
      else toast('导入失败：不是有效的 JSON');
    };
    $('#clearChat').onclick = function () { window.Mem.clearChat(); $('#chatBody').innerHTML = ''; toast('对话已清空'); };
    $('#resetMem').onclick = function () {
      if (window.CloudSync.connected() || window.Store.handle) {
        toast('请先断开云端和文件同步；否则旧记录会重新合并回来');
        return;
      }
      if (confirm('确定清空此浏览器的学习记忆吗？这会重置掌握度、错题本、复习队列和对话历史，云端数据不会被删除。')) {
        window.Mem.reset(); $('#chatBody').innerHTML = ''; render(); toast('记忆已清空');
      }
    };
  }

  /* ============================================================
     AI 追问侧栏
     ============================================================ */
  let chatHelp = null;

  function helpOptionTexts(el, q) {
    if (el.dataset.aiHelpOrder && q && q.options) {
      const ordered = el.dataset.aiHelpOrder.split(',').map(function (id) {
        const option = q.options.find(function (o) { return o.id === id; });
        return option && option.text;
      });
      if (ordered.length === q.options.length && ordered.every(Boolean)) return ordered;
    }
    const root = el.closest('.assessment-card,.quiz,.practice-decision,.kb-check');
    if (!root || !q || !q.options) return (q && q.options || []).map(function (o) { return o.text || o; });
    const buttons = Array.from(root.querySelectorAll('[data-answer-id],[data-learn-answer],[data-review-answer],[data-spaced-answer],[data-assess-answer]'));
    if (!buttons.length) return q.options.map(function (o) { return o.text || o; });
    return buttons.map(function (button) {
      const id = button.dataset.answerId || button.dataset.learnAnswer || button.dataset.reviewAnswer || button.dataset.spacedAnswer || button.dataset.assessAnswer;
      const option = q.options.find(function (o) { return o.id === id; });
      return option ? option.text : '';
    }).filter(Boolean);
  }

  function helpContextFor(el) {
    const kind = el.dataset.aiHelpKind, id = el.dataset.aiHelpId;
    const route = parseHash().route;
    if (kind === 'term') {
      const t = T(id);
      return t && window.AIHelp.topic({ id: id, scope: id, title: t.name, termId: id, summary: t.one,
        detail: t.example + '；' + t.pm, route: route });
    }
    if (kind === 'kb-topic') {
      const x = window.KnowledgeBase.get(id);
      return x && window.AIHelp.topic({ id: id, scope: 'help:knowledge:' + id, title: x.title, summary: x.summary,
        detail: x.application, route: route });
    }
    if (kind === 'kb-question') {
      const x = window.KnowledgeBase.get(id), box = el.closest('.kb-check');
      if (!x || !box) return null;
      const buttons = Array.from(box.querySelectorAll('[data-kb-answer]'));
      const selectedId = el.dataset.aiHelpSelected || box.dataset.selectedOptionId;
      const selected = buttons.find(function (b) { return b.dataset.kbAnswer === selectedId; });
      const correct = buttons.find(function (b) { return b.dataset.kbAnswer === box.dataset.correct; });
      return window.AIHelp.question({ kind: 'knowledge', id: id,
        title: x.title + ' · 快速自测', prompt: box.querySelector('h2').textContent, route: route,
        options: buttons.map(function (b) { return b.dataset.answerText; }), answered: !!box.dataset.done,
        selectedText: selected && selected.dataset.answerText, correctText: correct && correct.dataset.answerText,
        wasCorrect: selectedId === box.dataset.correct,
        reason: selected && selected.dataset.answerReason, explanation: correct && correct.dataset.answerReason });
    }
    if (kind === 'learning') {
      const termId = el.dataset.aiHelpTerm;
      const term = T(termId);
      const q = term && window.LearningQuiz.bank(termId).find(function (item) { return item.id === id; });
      if (!q) return null;
      const selectedId = el.dataset.aiHelpSelected || (el.closest('.quiz') || {}).dataset?.selectedOptionId;
      const answered = el.dataset.aiHelpAnswered === '1';
      const selected = q.options.find(function (o) { return o.id === selectedId; });
      const correct = q.options.find(function (o) { return o.id === q.correctOptionId; });
      const detail = answered && selected ? window.Explanations.learning(q, term, selected.id) : null;
      return window.AIHelp.question({ kind: 'learning', id: id, termId: termId,
        title: term.name + ' · 知识点题', prompt: q.prompt, options: helpOptionTexts(el, q), route: route,
        answered: answered, selectedText: selected && selected.text, correctText: correct && correct.text,
        wasCorrect: selectedId === q.correctOptionId,
        reason: detail && detail.selectedReason, explanation: q.explanation });
    }
    if (kind === 'interview') {
      const questions = window.Lab.interviewQuestions();
      const q = questions.find(function (item) { return item.id === id; });
      if (!q) return null;
      const iv = window.Lab.interview();
      const answer = iv.answers[questions.findIndex(function (item) { return item.id === id; })];
      const pending = iv.pendingOpen && iv.pendingOpen.questionId === id ? iv.pendingOpen : null;
      const selectedId = el.dataset.aiHelpSelected || (answer && answer.value);
      const selected = q.options && q.options.find(function (o) { return o.id === selectedId; });
      const correct = q.options && q.options.find(function (o) { return o.id === q.correctOptionId; });
      const termId = (q.topics || []).find(function (topicId) { return !!T(topicId); }) ||
        (window.INTERVIEW_GROUP_TERMS || {})[q.variantGroup] || '';
      const answered = el.dataset.aiHelpAnswered === '1';
      const detail = answered && q.type === 'mcq' && selected ? window.Explanations.interview(q, selected.id) : null;
      return window.AIHelp.question({ kind: 'interview', id: id, termId: termId,
        title: '面试测评 · ' + (window.INTERVIEW_DIMS[q.dimension] || {}).name,
        prompt: q.prompt, options: helpOptionTexts(el, q), route: route,
        answered: answered, selectedText: selected && selected.text, correctText: correct && correct.text,
        wasCorrect: selectedId === q.correctOptionId,
        reason: detail && detail.selectedReason, explanation: q.type === 'open' ? q.answerOutline : q.explanation,
        userAnswer: (pending && pending.text) || (answer && answer.text) });
    }
    if (kind === 'practice-task' || kind === 'practice-decision') {
      const p = window.Lab.exercise(id), rec = window.Lab.practiceRec(id);
      if (!p) return null;
      if (kind === 'practice-task') return window.AIHelp.question({ kind: kind, id: id,
        title: p.title + ' · 实战任务', scenario: p.scenario, prompt: p.task, route: route,
        answered: el.dataset.aiHelpAnswered === '1', userAnswer: rec.submittedAnswer || rec.answer,
        explanation: p.reference.join('；') });
      const selectedIndex = rec.decision;
      const visibleChoices = Array.from((el.closest('.practice-decision') || document).querySelectorAll('[data-practice-choice]'))
        .map(function (button) { return p.decision.options[Number(button.dataset.practiceChoice)]; });
      return window.AIHelp.question({ kind: kind, id: id, title: p.title + ' · 关键判断',
        scenario: p.scenario, prompt: p.decision.q, options: visibleChoices.length ? visibleChoices : p.decision.options, route: route,
        answered: selectedIndex != null, selectedText: selectedIndex != null ? p.decision.options[selectedIndex] : '',
        wasCorrect: selectedIndex === p.decision.a,
        correctText: p.decision.options[p.decision.a], reason: selectedIndex != null ? (p.decision.reasons || {})[selectedIndex] : '',
        explanation: p.decision.why });
    }
    return null;
  }

  function openContextHelp(el) {
    if (streaming) { toast('请等当前回答完成，再切换问题'); return; }
    const context = helpContextFor(el);
    if (!context) { toast('暂时无法读取这道题，请重试'); return; }
    if (context.kind === 'question' && !window.AIHelp.canAskQuestion(context.answered)) {
      toast('请先完成这道题，再问 AI 解析'); return;
    }
    context.sourceKind = el.dataset.aiHelpKind;
    chatHelp = context;
    openChat();
    void send(window.AIHelp.opener(context), true);
  }

  function chatScope() { return chatHelp ? chatHelp.scope : currentTerm ? currentTerm.id : null; }
  function chatTerm() { return chatHelp && chatHelp.termId ? T(chatHelp.termId) : currentTerm; }

  function openChat() {
    $('#chat').classList.remove('hidden');
    $('#chat').setAttribute('aria-hidden', 'false');
    $('#toggleChat').setAttribute('aria-expanded', 'true');
    updateChatCtx();
    setTimeout(function () { $('#chatInput').focus(); }, 50);
  }
  function closeChat() {
    $('#chat').classList.add('hidden');
    $('#chat').setAttribute('aria-hidden', 'true');
    $('#toggleChat').setAttribute('aria-expanded', 'false');
  }

  function updateModePill() {
    const cfg = window.LLM.getCfg();
    const p = $('#modePill');
    if (cfg.enabled && cfg.apiKey) { p.textContent = '在线 · ' + cfg.model; p.classList.add('on'); }
    else { p.textContent = '离线讲解'; p.classList.remove('on'); }
  }

  function updateChatCtx() {
    const c = $('#chatCtx');
    c.textContent = chatHelp ? chatHelp.title : currentTerm ? ('正在看：' + currentTerm.name) : '未选择概念';
    const anchor = $('#chatAnchor');
    anchor.hidden = !chatHelp;
    if (chatHelp) anchor.innerHTML = '<b>' + (chatHelp.kind === 'topic' ? '当前知识点' : chatHelp.answered ? '已提交 · 可完整解析' : '答题中 · 先给思路') +
      '</b><p>' + esc(chatHelp.prompt) + '</p><small>' +
      (window.LLM.getCfg().enabled && window.LLM.getCfg().apiKey
        ? (chatHelp.answered ? '本题、你的作答与提问会发送给你配置的模型供应商。' : '本题与提问会发送给你配置的模型供应商。')
        : '当前为离线提示；配置模型后可自由追问。') + '</small>';
    const q = $('#chatQuick');
    const qs = chatHelp && chatHelp.kind === 'question'
      ? (chatHelp.answered ? ['我错在哪一步', '正确答案为什么成立', '换个场景再讲'] : ['题干关键条件是什么', '先给一个提示', '举个相似但不同的例子'])
      : chatHelp && chatHelp.kind === 'topic'
      ? ['用一个真实案例讲', '和相邻方案有什么区别', '什么时候不该用']
      : currentTerm
      ? ['举个生活例子', '为什么需要它', '用一个 8 岁小孩能懂的比喻', '它和别的方案比有什么代价']
      : ['我该从哪开始学', 'Agent 和 Chatbot 有什么区别', '给我一个学习路线'];
    q.innerHTML = qs.map(function (x) { return '<button type="button" class="q">' + x + '</button>'; }).join('');
    const history = window.Mem.chatHistory(chatScope());
    const clear = $('#chatClear');
    clear.disabled = !history.length || streaming;
    clear.title = chatHelp ? '清空当前题目的对话' : currentTerm ? '清空「' + currentTerm.name + '」的对话' : '清空未选择概念时的对话';
    clear.setAttribute('aria-label', clear.title);
    if (!streaming && !$('#chat').classList.contains('hidden') && renderedChatContext !== chatScope()) renderChatHistory();
  }

  let renderedChatContext = undefined;

  function signalHTML(sig) {
    if (!sig) return '';
    const diff = (sig.difficulty || []).map(function (key) { return window.Mentor.DIFFICULTIES[key]; }).filter(Boolean);
    const styles = (sig.styleWorked || []).map(function (key) { return window.Mentor.STYLES[key]; }).filter(Boolean);
    const parts = [];
    if (diff.length) parts.push('困难：' + diff.join('、'));
    if (styles.length) parts.push('有效讲法：' + styles.join('、'));
    if (!parts.length) parts.push('理解状态：' + ({ yes: '已理解', partly: '继续观察', no: '还没懂' }[sig.understood] || '继续观察'));
    return '<div class="signal">🧠 导师记录 · ' + esc(parts.join(' · ')) + '</div>';
  }

  function renderChatHistory() {
    const b = $('#chatBody');
    b.innerHTML = '';
    renderedChatContext = chatScope();
    const history = window.Mem.chatHistory(chatScope());
    if (!history.length) { welcomeMsg(); return; }
    const signals = window.Mentor.state().signals;
    history.forEach(function (m) {
      const bubble = addMsg(m.role === 'user' ? 'user' : 'ai', m.role === 'user' ? m.content : md(m.content));
      const sig = m.signalId ? signals.find(function (s) { return s.id === m.signalId; }) : null;
      if (sig) bubble.parentNode.insertAdjacentHTML('beforeend', signalHTML(sig));
    });
    b.scrollTop = b.scrollHeight;
  }

  function welcomeMsg() {
    const b = $('#chatBody');
    b.innerHTML = '<div class="msg ai"><div class="who">AI</div><div class="bubble">' +
      (chatHelp ? '这道题或知识点已经带入当前对话。你可以直接说哪里没懂。' :
        '选一个概念后直接追问，我会结合你的学习记录换一种讲法。<br><br>也可以现在问：<b>我该从哪开始学？</b>') +
      '</div></div>';
  }

  function addMsg(role, htmlText, cls) {
    const b = $('#chatBody');
    const d = document.createElement('div');
    d.className = 'msg ' + role + (cls ? ' ' + cls : '');
    d.innerHTML = '<div class="who">' + (role === 'user' ? '你' : 'AI') + '</div>' +
      '<div class="bubble">' + (role === 'user' ? esc(htmlText) : htmlText) + '</div>';
    b.appendChild(d);
    b.scrollTop = b.scrollHeight;
    return d.querySelector('.bubble');
  }

  let streaming = false;

  async function send(text, automatic) {
    if (streaming || !text.trim()) return;
    if (text.length > 2000) { toast('一次提问请控制在 2000 字以内'); return; }
    const termAtSend = chatTerm();
    const helpAtSend = chatHelp;
    const scopeAtSend = chatScope();
    const termId = termAtSend ? termAtSend.id : null;
    streaming = true;
    $('#chatSend').disabled = true;
    addMsg('user', text);
    $('#chatInput').value = '';

    const bubble = addMsg('ai', '');
    bubble.innerHTML = '<span class="cursor"></span>';
    let acc = '';
    abortCtl = new AbortController();

    // 记录追问偏好（习惯画像的输入）
    if (!automatic) window.Mem.logAsk(text);

    const res = await window.LLM.ask(text, termAtSend, function (delta) {
      acc += delta;
      bubble.innerHTML = md(acc) + '<span class="cursor"></span>';
      const b = $('#chatBody'); b.scrollTop = b.scrollHeight;
    }, abortCtl.signal, helpAtSend);

    const answerText = acc || res.fallback || '';
    bubble.innerHTML = md(answerText);
    $('#chatSend').disabled = false;
    streaming = false;

    if (res.mode === 'error') {
      bubble.innerHTML = md(answerText) +
        '<div class="signal">⚠️ 在线调用失败：' + esc(res.error) + '。已切换为离线讲解，可到设置检查 API 配置。</div>';
    }
    if (res.mode !== 'abort') {
      const signal = termId && !automatic ? window.Mentor.record(termId,
        res.signals || window.Mentor.infer(text, termId), res.signals ? 'chat-model' : 'chat-rule') : null;
      window.Mem.pushChat('user', text, scopeAtSend);
      window.Mem.pushChat('assistant', answerText, scopeAtSend, signal ? signal.id : null);
      if (termId && !automatic) window.Mem.detectSignal(text, termId);
      if (signal && bubble.isConnected) bubble.parentNode.insertAdjacentHTML('beforeend', signalHTML(signal));
      renderSidebar();
      if (chatScope() !== scopeAtSend) renderChatHistory();
    }
    updateChatCtx();
    $('#chatBody').scrollTop = $('#chatBody').scrollHeight;
  }

  function askQuick(q) { $('#chatInput').value = q; send(q); }

  $('#chatSend').onclick = function () { send($('#chatInput').value); };
  $('#chatInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(this.value); }
  });
  $('#chatQuick').addEventListener('click', function (e) {
    const q = e.target.closest('.q'); if (q) askQuick(q.textContent);
  });
  $('#toggleChat').onclick = function () {
    const c = $('#chat');
    if (c.classList.contains('hidden')) openChat(); else closeChat();
  };
  $('#chatClear').onclick = function () {
    const id = chatScope();
    const label = chatHelp ? '这道题的' : currentTerm ? '「' + currentTerm.name + '」的' : '当前全局';
    if (!window.Mem.chatHistory(id).length || !confirm('清空' + label + '对话？导师画像里的学习信号会保留。')) return;
    window.Mem.clearChat(id);
    renderChatHistory();
    updateChatCtx();
    toast('当前对话已清空');
  };
  $('#chatClose').onclick = closeChat;

  /* ---------- 其他 ---------- */
  const memPeek = $('#memPeek');
  if (memPeek) memPeek.onclick = function () { go('my'); };
  /* ---------- 阅读深度：读到末尾算「完成」，中途离开算「离开」 ---------- */
  let deepRead = false;
  $('#content').addEventListener('scroll', function () {
    const el = $('#content');
    $('#topbar').classList.toggle('scrolled', el.scrollTop > 4);
    if (currentTerm && !deepRead && el.scrollHeight > 0) {
      const pct = (el.scrollTop + el.clientHeight) / el.scrollHeight;
      if (pct > 0.85) { deepRead = true; window.Mem.finish(currentTerm.id, true); }
    }
  });
  window.addEventListener('hashchange', function () {
    if (currentTerm) window.Mem.finish(currentTerm.id, deepRead);
    deepRead = false;
    render();
  });

  /* ---------- 阅读心跳 ----------
     每 12 秒把已读时长结算一次。这样「读完这一页」当场就算数，
     不用等到离开页面才补记 —— 计划里「读一遍」这个条件才有意义。 */
  setInterval(function () {
    if (!currentTerm || document.visibilityState === 'hidden') return;
    const now = Date.now();
    const d = now - termEnterAt;
    if (d < 3000) return;
    window.Mem.dwell(currentTerm.id, d);
    termEnterAt = now;
    syncStripText();
  }, 12000);
  window.addEventListener('pagehide', function () {
    if (currentTerm) window.Mem.dwell(currentTerm.id, Date.now() - termEnterAt);
  });

  /* ---------- 全部展开（碎片时段被收起的内容） ---------- */
  let forceExpand = false;
  document.addEventListener('click', function (e) {
    if (e.target.closest('#expandAll')) { forceExpand = true; render(); }
  });

  /* ---------- 启动 ---------- */
  (async function boot() {
    await window.Store.init();
    window.Store.onChange = function () { renderSidebar(); };
    // 先把本设备旧错题转成可合并的基线，再读取另一设备的云端记录。
    window.LearnerMemory.initialize();
    await window.CloudSync.init();
    window.CloudSync.onChange = function (cloud) {
      const status = $('#cloudStatus');
      if (status) {
        status.textContent = cloud.status === 'synced' ? '已同步' : cloud.status === 'syncing' ? '同步中' :
          cloud.status === 'error' ? '同步失败' : '未连接';
        status.className = 'tag ' + (cloud.status === 'synced' ? 'green' : cloud.status === 'error' ? 'red' : 'orange');
      }
      const error = $('#cloudError');
      if (error) error.textContent = cloud.lastError || '';
    };
    window.Mem.init();
    window.SpacedReview.initialize();
    render();
    updateModePill();
    closeChat();
  })();

})();
