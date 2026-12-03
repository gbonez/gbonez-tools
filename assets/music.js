(() => {
  'use strict';

  // Base URL of the music API (no trailing slash). See music/README.md for the endpoints it must serve.
  const PRODUCTION_API = '';
  const LOCAL_API = 'http://127.0.0.1:8000/music';

  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const override = local ? new URLSearchParams(location.search).get('api') : null;
  const api = (override || (local ? LOCAL_API : PRODUCTION_API)).replace(/\/+$/, '');
  const page = document.body.dataset.page;
  const $ = id => document.getElementById(id);
  const number = value => Number(value || 0).toLocaleString('en-US');
  const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const dayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  // API values are rendered as text only; links and images must stay on Spotify hosts.
  function safeUrl(value, hosts) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && hosts.some(host => host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host) ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  const IMAGE_HOSTS = ['i.scdn.co', 'mosaic.scdn.co', '.spotifycdn.com'];

  const plural = (count, word) => `${number(count)} ${word}${count === 1 ? '' : 's'}`;

  async function get(path, params, signal) {
    if (!api) throw new Error('Music API URL is not configured.');
    const query = params ? `?${params}` : '';
    const response = await fetch(`${api}/${path}${query}`, { signal });
    if (!response.ok) throw new Error(`Request failed: ${response.status}`);
    return response.json();
  }

  function cover(url, className) {
    const safe = safeUrl(url, IMAGE_HOSTS);
    if (!safe) return el('span', null, `${className} rank-img--blank`);
    const img = el('img', null, className);
    img.src = safe;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    return img;
  }

  function nameNode(name, url) {
    const safe = url ? safeUrl(url, ['open.spotify.com']) : '';
    const node = el(safe ? 'a' : 'span', name, 'rank-name');
    if (safe) {
      node.href = safe;
      node.target = '_blank';
      node.rel = 'noopener noreferrer';
    }
    return node;
  }

  function rankRow({ rank, image, name, url, sub, extra, plays, share, first }) {
    const row = el('li', null, `rank-row${rank == null ? ' rank-row--plain' : ''}${first ? ' is-first' : ''}`);
    row.style.setProperty('--share', String(Math.max(0, Math.min(1, share || 0))));
    if (rank != null) row.append(el('span', String(rank).padStart(2, '0'), 'rank-no'));
    row.append(cover(image, 'rank-img'));
    const text = el('div');
    text.append(nameNode(name, url));
    if (sub) text.append(el('span', sub, 'rank-sub'));
    row.append(text);
    if (extra !== undefined) {
      const holder = el('div', null, 'rank-extra');
      if (extra) holder.append(extra);
      row.append(holder);
    }
    const count = el('div', number(plays), 'rank-plays');
    count.append(el('small', plays === 1 ? 'play' : 'plays'));
    row.append(count);
    return row;
  }

  function genreLines(bySource) {
    const wrap = el('div', null, 'genre-lines');
    let any = false;
    for (const [source, genres] of Object.entries(bySource || {})) {
      if (!Array.isArray(genres) || !genres.length) continue;
      const line = el('div');
      line.append(el('b', source), document.createTextNode(genres.slice(0, 5).join(', ')));
      wrap.append(line);
      any = true;
    }
    if (!any) wrap.textContent = 'No genre data yet';
    return wrap;
  }

  // ---------- overview ----------
  function showMessage(title, detail) {
    const message = $('message');
    message.replaceChildren(document.createTextNode(title));
    if (detail) message.append(el('small', detail));
    message.hidden = false;
  }

  function bars(container, values, labelFor) {
    container.replaceChildren();
    const peak = Math.max(1, ...values);
    values.forEach((value, index) => {
      const bar = el('i');
      bar.style.setProperty('--v', String(value / peak));
      if (!value) bar.dataset.zero = '';
      bar.title = labelFor(index, value);
      container.append(bar);
    });
    return peak;
  }

  function heroLine(track) {
    if (track.plays >= 15) return `${track.name}: ${number(track.plays)} plays in 30 days. It's a lifestyle now.`;
    if (track.plays >= 6) return `${track.name} keeps coming back. ${number(track.plays)} plays, zero shame.`;
    if (track.plays > 1) return `${track.name} leads the month with ${number(track.plays)} plays. A quiet reign.`;
    return `A single play puts ${track.name} on top. Commitment is optional.`;
  }

  async function home() {
    $('tops').hidden = true;
    try {
      const data = await get('summary', 'period=30d');
      $('statPlays').textContent = number(data.total_plays);
      $('statTracks').textContent = number(data.unique_tracks);
      $('statArtists').textContent = number(data.unique_artists);
      $('statMinutes').textContent = number(data.listening_minutes);
      if (!data.total_plays) {
        $('heroLine').textContent = 'Nothing played in the last 30 days. Suspicious.';
        $('heroStamp').textContent = data.latest_play ? `Last play ${dateFormat.format(new Date(data.latest_play))}` : 'Waiting for the first scan';
        showMessage('Silence.', 'No plays have been logged in the last 30 days yet. Check back soon.');
        return;
      }
      $('message').hidden = true;
      $('tops').hidden = false;
      $('patterns').hidden = false;
      const top = data.top_tracks[0];
      $('heroLine').textContent = heroLine(top);
      $('heroStamp').textContent = `Updated through ${dateFormat.format(new Date(data.latest_play))}`;
      const art = $('heroArt');
      const safe = safeUrl(top.image_url, IMAGE_HOSTS);
      if (safe) {
        $('heroEmpty').remove();
        const figure = el('figure', null, 'cover-poster');
        const img = el('img');
        img.src = safe;
        img.alt = `Cover art for ${top.name}`;
        img.referrerPolicy = 'no-referrer';
        figure.append(img);
        art.append(figure);
      }
      art.append(el('span', `No. 1\n${plural(top.plays, 'play')}`, 'hero__art-stamp'));
      const label = el('div', null, 'hero__art-label');
      label.append(el('span', 'On top this month', 'meta'), el('strong', top.name), el('span', top.subtitle, 'meta'));
      art.append(label);

      $('topTracks').replaceChildren(...data.top_tracks.map((item, index) => rankRow({
        rank: item.rank, image: item.image_url, name: item.name, url: item.url, sub: item.subtitle,
        plays: item.plays, share: item.share, first: index === 0,
      })));
      $('topArtists').replaceChildren(...data.top_artists.map((item, index) => rankRow({
        rank: item.rank, image: item.image_url, name: item.name,
        sub: item.top_track ? `Most played: ${item.top_track}` : '', plays: item.plays, share: item.share, first: index === 0,
      })));

      const days = data.plays_by_day;
      const peak = bars($('dayBars'), days.map(day => day.plays), index => `${days[index].date}: ${plural(days[index].plays, 'play')}`);
      $('dayMax').textContent = `Peak ${number(peak)} / day`;
      if (days.length) {
        $('dayFrom').textContent = days[0].date;
        $('dayTo').textContent = days[days.length - 1].date;
      }
      bars($('hourBars'), data.plays_by_hour, index => `${String(index).padStart(2, '0')}:00 UTC: ${plural(data.plays_by_hour[index], 'play')}`);
      const cloud = $('genreCloud');
      cloud.replaceChildren(...data.top_genres.map(genre => {
        const word = el('span', genre.name);
        word.style.setProperty('--v', String(genre.share));
        word.title = plural(genre.plays, 'play');
        return word;
      }));
      if (!data.top_genres.length) cloud.textContent = 'Genres are still being looked up.';
    } catch (_) {
      $('heroLine').textContent = 'The signal dropped.';
      $('heroStamp').textContent = 'Archive offline';
      showMessage('Signal lost.', 'The listening archive is unavailable right now. Try again in a minute.');
    }
  }

  // ---------- library pages ----------
  function library() {
    const form = $('filters');
    const list = $('rankList') || $('feed');
    const message = $('message');
    const previous = $('previous');
    const next = $('next');
    const kind = document.body.dataset.kind;
    const isTracks = page === 'tracks';
    const isFeed = page === 'recent';
    const perPage = isTracks ? 25 : 50;
    const periods = [...document.querySelectorAll('#periods button')];
    const sortButtons = [...document.querySelectorAll('#sorts button')];
    let period = (periods.find(button => button.getAttribute('aria-pressed') === 'true') || {}).dataset?.period || 'all';
    let sort = 'plays';
    let current = 1;
    let peak = 0;
    let controller;

    function params() {
      const query = new URLSearchParams(new FormData(form));
      for (const [key, value] of [...query]) if (!value.trim()) query.delete(key);
      if (query.has('start') || query.has('end')) period = null;
      else if (!period) period = 'all';
      if (period) query.set('period', period);
      if (isTracks) query.set('sort', sort);
      query.set('page', String(current));
      query.set('per_page', String(perPage));
      return query;
    }

    function syncButtons() {
      periods.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.period === period)));
      sortButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.sort === sort)));
    }

    function status(total, label, extra) {
      $('resultCount').textContent = `${number(total)} ${label}${extra ? ` · ${extra}` : ''}`;
      const names = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '365d': 'Last 12 months', all: 'All time' };
      $('filterStatus').textContent = period ? names[period] : 'Custom dates';
      const pages = Math.max(1, Math.ceil(total / perPage));
      $('pageLabel').textContent = `Page ${current} / ${pages}`;
      previous.disabled = current <= 1;
      next.disabled = current >= pages;
    }

    function empty(title, detail) {
      list.replaceChildren();
      showMessage(title, detail);
      previous.disabled = true;
      next.disabled = true;
    }

    function renderTracks(data) {
      peak = Math.max(peak, ...data.songs.map(song => song.plays));
      list.replaceChildren(...data.songs.map((song, index) => rankRow({
        rank: sort === 'plays' ? (current - 1) * perPage + index + 1 : null,
        image: song.album_image_url, name: song.name, url: song.spotify_url,
        sub: `${song.artist}${song.album ? ` · ${song.album}` : ''}`,
        extra: genreLines(song.genres_by_source), plays: song.plays, share: song.plays / peak,
      })));
      status(data.total_songs, data.total_songs === 1 ? 'track' : 'tracks', plural(data.total_plays, 'play'));
    }

    function renderRanking(data) {
      const names = { artists: 'artists', albums: 'albums', genres: 'genres' };
      list.replaceChildren(...data.items.map(item => rankRow({
        rank: item.rank, image: item.image_url, name: item.name, sub: item.subtitle,
        extra: el('span', `${plural(item.tracks, 'track')}${item.top_track && kind !== 'genres' ? ` · top: ${item.top_track}` : ''}`, 'genre-lines'),
        plays: item.plays, share: item.share,
      })));
      status(data.total, names[kind], plural(data.total_plays, 'play'));
    }

    function renderFeed(data) {
      list.replaceChildren();
      let day = '';
      let group;
      for (const play of data.plays) {
        const when = new Date(play.played_at);
        const label = dayFormat.format(when);
        if (label !== day) {
          day = label;
          list.append(el('h2', label, 'day-head'));
          group = el('ol', null, 'rank-list');
          list.append(group);
        }
        const row = rankRow({
          image: play.album_image_url, name: play.name, url: play.spotify_url,
          sub: `${play.artist}${play.album ? ` · ${play.album}` : ''}`, extra: genreLines(play.genres_by_source), plays: 0, share: 0,
        });
        row.lastChild.replaceChildren(el('span', timeFormat.format(when), 'feed-time'), el('small', 'UTC'));
        group.append(row);
      }
      status(data.total, data.total === 1 ? 'play' : 'plays');
    }

    async function load() {
      if (controller) controller.abort();
      controller = new AbortController();
      const query = params();
      syncButtons();
      message.hidden = true;
      $('resultCount').textContent = 'Loading…';
      try {
        if (isTracks) {
          const data = await get('history', query, controller.signal);
          if (!data.total_songs) return noResults();
          renderTracks(data);
        } else if (isFeed) {
          const data = await get('plays', query, controller.signal);
          if (!data.total) return noResults();
          renderFeed(data);
        } else {
          const data = await get(`top/${kind}`, query, controller.signal);
          if (!data.total) return noResults();
          renderRanking(data);
        }
        message.hidden = true;
        message.replaceChildren();
      } catch (error) {
        if (error.name === 'AbortError') return;
        $('resultCount').textContent = 'Unavailable';
        $('filterStatus').textContent = '';
        empty('Signal lost.', 'The listening archive is unavailable right now. Try again in a minute.');
      }
    }

    function noResults() {
      $('resultCount').textContent = '0 results';
      $('filterStatus').textContent = '';
      $('pageLabel').textContent = 'Page 1 / 1';
      empty('Nothing here.', 'Nothing matches those filters. Try a wider period or fewer filters.');
    }

    function restart() { current = 1; peak = 0; load(); }

    periods.forEach(button => button.addEventListener('click', () => {
      period = button.dataset.period;
      form.querySelectorAll('[name=start], [name=end]').forEach(input => { input.value = ''; });
      restart();
    }));
    sortButtons.forEach(button => button.addEventListener('click', () => { sort = button.dataset.sort; restart(); }));
    form.addEventListener('submit', event => { event.preventDefault(); restart(); });
    form.addEventListener('reset', () => {
      period = kind ? '30d' : 'all';
      sort = 'plays';
      setTimeout(restart, 0);
    });
    previous.addEventListener('click', () => { if (current > 1) { current -= 1; load(); window.scrollTo({ top: 0 }); } });
    next.addEventListener('click', () => { current += 1; load(); window.scrollTo({ top: 0 }); });

    const datalist = $('genreList');
    if (datalist) {
      get('genres').then(data => {
        datalist.replaceChildren(...data.genres.map(genre => { const option = el('option'); option.value = genre; return option; }));
      }).catch(() => {});
    }
    load();
  }

  if (page === 'home') home();
  else library();
})();
