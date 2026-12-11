// 复用测验组件。用法：
// <div class="quiz" data-answer="2" data-explain="解释文字">
//   <p class="q">题目</p>
//   <button>选项0</button><button>选项1</button><button>选项2</button>
// </div>
// data-answer 是正确选项的下标（从 0 开始）。点击后立即给出对错和解释。
(function () {
  var css = document.createElement('style');
  css.textContent =
    '.quiz{background:var(--panel);border:1px solid var(--rule);padding:.9rem 1rem;margin:1.2rem 0}' +
    '.quiz .q{margin:0 0 .6rem;font-weight:600}' +
    '.quiz button{display:block;width:100%;text-align:left;margin:.35rem 0;padding:.5rem .7rem;' +
    'font:inherit;font-size:.95em;color:var(--fg);background:var(--bg);border:1px solid var(--rule);cursor:pointer}' +
    '.quiz button:hover{border-color:var(--accent)}' +
    '.quiz button.right{border-color:var(--ok);outline:2px solid var(--ok)}' +
    '.quiz button.wrong{border-color:var(--hi);text-decoration:line-through}' +
    '.quiz .fb{margin:.6rem 0 0;font-size:.95em}' +
    '.quiz-score{font-weight:600;margin-top:1rem}';
  document.head.appendChild(css);

  function init() {
    var quizzes = Array.prototype.slice.call(document.querySelectorAll('.quiz'));
    var firstTry = 0, done = 0;
    var score = document.querySelector('.quiz-score');
    quizzes.forEach(function (qz) {
      var ans = Number(qz.dataset.answer);
      var tries = 0, solved = false;
      var fb = document.createElement('p');
      fb.className = 'fb';
      fb.setAttribute('aria-live', 'polite');
      qz.appendChild(fb);
      Array.prototype.forEach.call(qz.querySelectorAll('button'), function (b, i) {
        b.type = 'button';
        b.addEventListener('click', function () {
          if (solved) return;
          tries++;
          if (i === ans) {
            solved = true;
            b.classList.add('right');
            fb.innerHTML = '✓ 对。' + (qz.dataset.explain || '');
            done++;
            if (tries === 1) firstTry++;
            if (score) score.textContent = '第一次就答对：' + firstTry + ' / ' + quizzes.length +
              (done === quizzes.length ? '（全部完成）' : '');
          } else {
            b.classList.add('wrong');
            fb.textContent = '✗ 再想想：' + (b.dataset.why || '回到上面对应的小节找依据。');
          }
        });
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
