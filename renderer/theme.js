/* 主题要在首帧前定下来，避免闪一下白/黑 */
    try {
      var q = new URLSearchParams(location.search).get('theme');
      var t = q || localStorage.getItem('ocbro-theme') || 'cyber';
      if (['cyber', 'lava', 'white'].indexOf(t) < 0) t = 'cyber';
      document.documentElement.setAttribute('data-theme', t);
    } catch (e) { }
