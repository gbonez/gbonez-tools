const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../subway/stats/stats.js'), 'utf8');

function createPage({ chartAvailable = true } = {}) {
    let now = '2026-03-08T04:30:00Z';
    const captured = {};
    const title = { textContent: '' };
    const canvas = {
        getContext: () => ({}),
        closest: () => ({ innerHTML: '' })
    };
    class FakeDate extends Date {
        constructor(...args) {
            super(...(args.length ? args : [now]));
        }
    }
    class FakeChart {
        constructor(ctx, config) {
            captured.chart = config;
        }
        destroy() {}
    }
    FakeChart.defaults = {
        font: {}, elements: { bar: {}, arc: {} },
        plugins: { tooltip: {}, legend: { labels: {} } }
    };
    const context = vm.createContext({
        Chart: FakeChart,
        Date: FakeDate,
        Intl,
        URLSearchParams,
        console: { log() {}, error() {} },
        window: { location: {}, matchMedia: () => ({ matches: true }) },
        document: {
            addEventListener(name, callback) {
                if (name === 'DOMContentLoaded') captured.domReady = callback;
            },
            querySelectorAll: () => captured.wrappers || [],
            getElementById: id => id === 'ridesOverTimeChart' ? canvas : title
        },
        captured
    });
    if (!chartAvailable) delete context.Chart;
    vm.runInContext(source, context);
    return {
        context,
        captured,
        setNow(value) { now = value; },
        run(code) { return vm.runInContext(code, context); }
    };
}

test('official transfer complexes combine lines without merging nearby stations', async () => {
    const page = createPage();
    const catalog = JSON.parse(fs.readFileSync(
        path.join(__dirname, '../data/transfer_stations.json'), 'utf8'
    ));
    page.context.fetch = async () => ({ ok: true, json: async () => catalog });
    await page.run('loadTransferStations()');
    const data = page.run(`consolidateStopsByLines([
        {stop_name:'Graham Ave', line:'L', count:4},
        {stop_name:'14 St', line:'F', count:2},
        {stop_name:'6 Ave', line:'L', count:2},
        {stop_name:'14 St-Union Sq', line:'L', count:1},
        {stop_name:'14 St-Union Sq', line:'4', count:1},
        {stop_name:'East Broadway', line:'F', count:2},
        {stop_name:'Jefferson St', line:'L', count:2}
    ], [])`);
    const counts = Object.fromEntries(plain(data).map(item => [item.stop_name, item.count]));
    assert.equal(counts['14 St/6 Ave'], 4);
    assert.equal(counts['14 St-Union Sq'], 2);
    assert.equal(counts['Graham Ave'], 4);
    assert.equal(page.run("getStationBorough('6 Ave', 'L')"), 'Manhattan');
    assert.equal(page.run("getStationBorough('Graham Ave', 'L')"), 'Brooklyn');
    assert.equal(page.run("getStationBorough('36 Ave', 'N')"), 'Queens');
    assert.equal(page.run("findStation('36 St', 'R')"), null);
    assert.equal(page.run("getStationBorough('36 St (Brooklyn, 4th Av)', 'R')"), 'Brooklyn');
    assert.equal(page.run("getStationBorough('36 St (Queens, Queens Blvd)', 'R')"), 'Queens');
    assert.equal(page.run("findStation('5 Ave/53 St', 'M').id"), 'F12');
    assert.equal(page.run("findStation('14 St-Union Sq extra', 'L')"), null);
    assert.notEqual(page.run("findTransferComplex('14 St', 'A').id"),
        page.run("findTransferComplex('14 St', 'F').id"));
    for (const line of ['L', '4', '5', '6', 'N', 'Q', 'R', 'W']) {
        assert.equal(page.run(`findTransferComplex('14 St-Union Sq', '${line}').id`), '602');
    }
});

test('visit and transfer counts use the line associated with each ride', async () => {
    const page = createPage();
    const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/transfer_stations.json'), 'utf8'));
    page.context.fetch = async () => ({ ok: true, json: async () => catalog });
    await page.run('loadTransferStations()');
    page.run(`captured.rides = [
        {line:'L', board_stop:'6 Ave', depart_stop:'Graham Ave', transferred:false},
        {line:'L', board_stop:'Graham Ave', depart_stop:'6 Ave', transferred:true},
        {line:'F', board_stop:'14 St', depart_stop:'East Broadway', transferred:false},
        {line:'F', board_stop:'East Broadway', depart_stop:'14 St', transferred:true}
    ]`);
    const visits = plain(page.run('consolidateStopsByLines(countStopsByLine(captured.rides))'));
    const transfers = plain(page.run('consolidateStopsByLines(countStopsByLine(captured.rides, true))'));
    assert.equal(visits.find(item => item.stop_name === '14 St/6 Ave').count, 4);
    assert.equal(transfers.find(item => item.stop_name === '14 St/6 Ave').count, 2);
});

test('groups lines at shared stations omitted from the named complex list', async () => {
    const page = createPage();
    const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/transfer_stations.json'), 'utf8'));
    page.context.fetch = async () => ({ ok: true, json: async () => catalog });
    await page.run('loadTransferStations()');
    const groups = plain(page.run(`consolidateStopsByLines([
        {stop_name:'Queensboro Plaza', line:'N', count:10},
        {stop_name:'Queensboro Plaza', line:'7', count:10},
        {stop_name:'145 St', line:'A', count:1},
        {stop_name:'145 St', line:'D', count:2},
        {stop_name:'W 4 St-Wash Sq', line:'A', count:3},
        {stop_name:'W 4 St-Wash Sq', line:'F', count:4}
    ])`));
    assert.deepEqual(groups.map(group => [group.stop_name, group.count]), [
        ['Queensboro Plaza', 20], ['W 4 St-Wash Sq', 7], ['145 St', 3]
    ]);
    assert.deepEqual(groups[0].lines.sort(), ['7', '7X', 'N', 'W']);
});

test('all-time and yearly line groups count every ride while other periods keep individual lines', () => {
    const page = createPage();
    page.context.rides = ['1', '2', '3', '4', '5', '6', 'A', 'C', 'E',
        'B', 'D', 'F', 'M', 'N', 'Q', 'R', 'W', 'J', 'Z', 'L', 'L', '6X']
        .map(line => ({ line }));
    page.context.popularLines = [{ line: 'L', ride_count: 2 }, { line: '1', ride_count: 1 }];
    for (const filter of ['all', 'year']) {
        const grouped = plain(page.run(`currentFilter = '${filter}'; processLineData(popularLines, rides)`));
        assert.deepEqual(Object.fromEntries(grouped.map(item => [item.line, item.ride_count])), {
            '1/2/3': 3, '4/5/6': 3, 'A/C/E': 3, 'B/D/F/M': 4,
            'N/Q/R/W': 4, 'J/Z': 2, L: 2, '6X': 1
        });
        assert.deepEqual(grouped.slice(0, 2).map(item => item.ride_count), [4, 4]);
    }
    for (const filter of ['month', 'week', 'day', 'custom']) {
        const ungrouped = plain(page.run(`currentFilter = '${filter}'; processLineData(popularLines, rides)`));
        assert.deepEqual(ungrouped.map(item => [item.line, item.ride_count]), [['L', 2], ['1', 1]]);
    }
});

test('every station offered by the ride form resolves to one official complex', async () => {
    const page = createPage();
    const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/transfer_stations.json'), 'utf8'));
    const stops = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/stops.json'), 'utf8'));
    page.context.fetch = async () => ({ ok: true, json: async () => catalog });
    await page.run('loadTransferStations()');
    page.context.options = stops;
    const unresolved = page.run(`Object.entries(options).flatMap(([line, names]) =>
        names.filter(name => !findStation(name, line)).map(name => line + ': ' + name)
    )`);
    assert.deepEqual(plain(unresolved), []);
});

test('all pages of rides are loaded for complete chart totals', async () => {
    const page = createPage();
    page.context.fetch = async url => {
        const pageNumber = new URL(url).searchParams.get('page');
        return { ok: true, json: async () => ({
            rides: [{ marker: pageNumber }], pagination: { pages: 2 }
        }) };
    };
    assert.deepEqual(plain(await page.run('loadRides(new URLSearchParams())')), [
        { marker: '1' }, { marker: '2' }
    ]);
});

test('a missing chart library shows an error instead of blank charts', async () => {
    const page = createPage({ chartAvailable: false });
    page.captured.wrappers = [{ innerHTML: '' }];
    await page.captured.domReady();
    assert.match(page.captured.wrappers[0].innerHTML, /Chart library failed to load/);
});

test('refreshes an existing chart when its wrapper returns to view', () => {
    const page = createPage();
    const calls = [];
    const canvas = {};
    const wrapper = { querySelector: () => canvas };
    const chart = { resize: () => calls.push('resize'), update: mode => calls.push(mode) };
    page.captured.wrappers = [wrapper];
    page.context.Chart.getChart = element => element === canvas ? chart : null;
    page.context.IntersectionObserver = class {
        constructor(callback) { page.captured.onIntersection = callback; }
        observe(element) { assert.equal(element, wrapper); }
    };
    page.run('setupChartVisibilityRefresh()');
    page.captured.onIntersection([{ target: wrapper, isIntersecting: false }]);
    assert.deepEqual(calls, []);
    page.captured.onIntersection([{ target: wrapper, isIntersecting: true }]);
    assert.deepEqual(calls, ['resize', 'none']);
});

function plain(value) {
    return JSON.parse(JSON.stringify(value));
}

test('filters and labels use New York calendar dates across midnight and daylight saving', () => {
    const page = createPage();
    page.run("currentFilter = 'week'");
    assert.deepEqual(plain(page.run('getDateFilter()')), { start: '2026-03-01', end: '2026-03-07' });
    page.setNow('2026-03-08T07:30:00Z');
    assert.deepEqual(plain(page.run('getDateFilter()')), { start: '2026-03-08', end: '2026-03-08' });
    assert.equal(
        page.run("formatDateRange(new Date('2025-01-01'), new Date('2025-12-31'), 'custom')"),
        'Custom: Jan 1, 25 - Dec 31, 25'
    );
    page.setNow('2026-01-01T04:30:00Z');
    page.run("currentFilter = 'year'");
    assert.deepEqual(plain(page.run('getDateFilter()')), { start: '2025-01-01', end: '2025-12-31' });
});

test('rides are grouped into their actual calendar day, week, month, and year', () => {
    const page = createPage();
    page.run("currentFilter = 'week'; updateRidesOverTimeChart([{date:'2026-12-14'}, {date:'2026-12-15'}, {date:'2026-12-15'}])");
    assert.deepEqual(plain(page.captured.chart.data.labels), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    assert.deepEqual(plain(page.captured.chart.data.datasets[0].data), [0, 1, 2, 0, 0, 0, 0]);

    page.run("currentFilter = 'month'; updateRidesOverTimeChart([{date:'2027-01-01'}, {date:'2027-01-04'}])");
    assert.deepEqual(plain(page.captured.chart.data.labels), ['12/28', '1/4']);
    assert.deepEqual(plain(page.captured.chart.data.datasets[0].data), [1, 1]);

    page.run("currentFilter = 'all'; updateRidesOverTimeChart([{date:'2026-12-31'}, {date:'2027-01-01'}])");
    const datasets = plain(page.captured.chart.data.datasets);
    assert.deepEqual(datasets.map(dataset => dataset.label), ['2026', '2027']);
    assert.equal(datasets[0].data[11], 1);
    assert.equal(datasets[1].data[0], 1);
});

test('a late response from an earlier filter cannot overwrite the latest results', async () => {
    const page = createPage();
    const pending = [];
    page.context.fetch = () => new Promise(resolve => pending.push(resolve));
    page.run(`
        showLoading = () => {};
        ensureCanvasElements = () => {};
        updateSummaryStats = rides => { captured.rides = rides; };
        updateVisitedStopsChart = () => {};
        updateTransferStopsChart = () => {};
        updatePopularLinesChart = () => {};
        updateBoroughChart = () => {};
        updateRidesOverTimeChart = () => {};
    `);

    page.run("currentFilter = 'year'");
    const older = page.run('loadAllData()');
    await Promise.resolve();
    page.run("currentFilter = 'all'");
    const newer = page.run('loadAllData()');
    await Promise.resolve();
    const resolveBatch = (offset, marker) => {
        for (let i = 0; i < 2; i++) {
            const body = i === 0 ? { rides: [{ marker }], pagination: { pages: 1 } } : [];
            pending[offset + i]({ ok: true, status: 200, json: async () => body });
        }
    };
    resolveBatch(2, 'new');
    await newer;
    resolveBatch(0, 'old');
    await older;
    assert.equal(page.captured.rides[0].marker, 'new');
});
