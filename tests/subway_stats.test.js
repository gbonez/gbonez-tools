const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../subway/stats/stats.js'), 'utf8');

function createPage() {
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
        console: { log() {}, error() {} },
        window: { location: {}, matchMedia: () => ({ matches: true }) },
        document: {
            addEventListener() {},
            getElementById: id => id === 'ridesOverTimeChart' ? canvas : title
        },
        captured
    });
    vm.runInContext(source, context);
    return {
        context,
        captured,
        setNow(value) { now = value; },
        run(code) { return vm.runInContext(code, context); }
    };
}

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
    page.run("currentFilter = 'all'");
    const newer = page.run('loadAllData()');
    const resolveBatch = (offset, marker) => {
        for (let i = 0; i < 4; i++) {
            const body = i === 0 ? { rides: [{ marker }] } : [];
            pending[offset + i]({ ok: true, status: 200, json: async () => body });
        }
    };
    resolveBatch(4, 'new');
    await newer;
    resolveBatch(0, 'old');
    await older;
    assert.equal(page.captured.rides[0].marker, 'new');
});
