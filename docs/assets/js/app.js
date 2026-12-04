/**
 * F1 Stats - Live session data with Tailwind CSS rendering
 */

const TEAM_COLORS = {
    'Mercedes': 'mercedes', 'Ferrari': 'ferrari', 'Red Bull Racing': 'redbull', 'Red Bull': 'redbull',
    'McLaren': 'mclaren', 'Alpine F1 Team': 'alpine', 'Alpine': 'alpine', 'Aston Martin F1 Team': 'astonmartin',
    'Aston Martin': 'astonmartin', 'Haas F1 Team': 'haas', 'Haas': 'haas', 'Williams': 'williams',
    'Audi': 'audi', 'Cadillac': 'cadillac', 'Cadillac F1 Team': 'cadillac', 'Racing Bulls': 'racingbulls', 'RB': 'racingbulls', 'RB F1 Team': 'racingbulls',
};

const TEAM_BG_COLORS = {
    'mercedes': 'bg-teal-500',
    'ferrari': 'bg-red-600',
    'redbull': 'bg-blue-700',
    'mclaren': 'bg-orange-500',
    'alpine': 'bg-blue-500',
    'astonmartin': 'bg-green-800',
    'haas': 'bg-gray-400',
    'williams': 'bg-blue-600',
    'audi': 'bg-red-800',
    'cadillac': 'bg-gray-300',
    'racingbulls': 'bg-gray-600',
};

let dataCache = { drivers: null, constructors: null, schedule: null, qualifying: null, results: null, driverMap: null };

async function loadLocalData(file) {
    try {
        const resp = await fetch(`data/${file}.json`);
        return resp.ok ? resp.json() : null;
    } catch { return null; }
}

async function loadLiveData() {
    try {
        const resp = await fetch('data/live/latest.json');
        return resp.ok ? resp.json() : null;
    } catch { return null; }
}

async function loadDriverMap() {
    if (dataCache.driverMap) return dataCache.driverMap;
    const data = await loadLocalData('drivers_2026');
    if (!data?.drivers) return {};
    dataCache.driverMap = {};
    for (const d of data.drivers) {
        dataCache.driverMap[d.driver_number] = d;
    }
    return dataCache.driverMap;
}

async function getDriverStandings() {
    if (!dataCache.drivers) dataCache.drivers = await loadLocalData('drivers');
    if (!dataCache.drivers) return { standings: [], round: 0, lastUpdated: null };
    const table = dataCache.drivers.MRData?.StandingsTable?.StandingsLists?.[0];
    if (!table) return { standings: [], round: 0, lastUpdated: null };
    return {
        standings: table.DriverStandings.map(s => ({
            position: parseInt(s.position),
            driver: s.Driver.code || `${s.Driver.givenName[0]}. ${s.Driver.familyName}`,
            team: s.Constructors[0]?.name || 'Unknown',
            points: parseInt(s.points), wins: parseInt(s.wins)
        })),
        round: parseInt(table.round),
        lastUpdated: dataCache.drivers.lastUpdated || null
    };
}

async function getConstructorStandings() {
    if (!dataCache.constructors) dataCache.constructors = await loadLocalData('constructors');
    if (!dataCache.constructors) return [];
    const table = dataCache.constructors.MRData?.StandingsTable?.StandingsLists?.[0];
    if (!table) return [];
    return table.ConstructorStandings.map(s => ({
        position: parseInt(s.position), constructor: s.Constructor.name,
        points: parseInt(s.points), wins: parseInt(s.wins)
    }));
}

async function getScheduleRaces() {
    if (!dataCache.schedule) dataCache.schedule = await loadLocalData('schedule');
    return dataCache.schedule?.MRData?.RaceTable?.Races || [];
}

function sessionDate(block) {
    if (!block?.date) return null;
    return new Date(`${block.date}T${block.time || '00:00:00Z'}`);
}

function raceWeekend(race) {
    const raceDate = sessionDate({ date: race.date, time: race.time });
    const stamps = ['FirstPractice', 'SecondPractice', 'ThirdPractice', 'Qualifying', 'Sprint', 'SprintQualifying', 'SprintShootout']
        .map(key => sessionDate(race[key]))
        .filter(Boolean);
    if (raceDate) stamps.push(raceDate);
    const start = new Date(Math.min(...stamps.map(d => d.getTime())));
    return { start, end: raceDate };
}

function formatWeekend(start, end) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const startDay = start.getUTCDate();
    const endDay = end.getUTCDate();
    const startMonth = months[start.getUTCMonth()];
    const endMonth = months[end.getUTCMonth()];
    if (start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear()) {
        return `${startDay}–${endDay} ${endMonth}`;
    }
    return `${startDay} ${startMonth}–${endDay} ${endMonth}`;
}

async function getNextRace() {
    const races = await getScheduleRaces();
    if (!races.length) return null;
    const now = new Date();
    const nextRace = races.find(r => new Date(`${r.date}T${r.time || '00:00:00Z'}`) > now);
    if (!nextRace) return null;

    const raceDate = new Date(`${nextRace.date}T${nextRace.time || '00:00:00Z'}`);
    const sessions = [];

    if (nextRace.FirstPractice) sessions.push({ name: 'FP1', date: sessionDate(nextRace.FirstPractice) });
    if (nextRace.SecondPractice) sessions.push({ name: 'FP2', date: sessionDate(nextRace.SecondPractice) });
    if (nextRace.ThirdPractice) sessions.push({ name: 'FP3', date: sessionDate(nextRace.ThirdPractice) });
    if (nextRace.SprintQualifying) sessions.push({ name: 'Sprint Quali', date: sessionDate(nextRace.SprintQualifying) });
    if (nextRace.Sprint) sessions.push({ name: 'Sprint', date: sessionDate(nextRace.Sprint) });
    if (nextRace.Qualifying) sessions.push({ name: 'Qualifying', date: sessionDate(nextRace.Qualifying) });
    sessions.push({ name: 'Race', date: raceDate });
    sessions.sort((a, b) => a.date - b.date);

    const weekend = raceWeekend(nextRace);
    const round = parseInt(nextRace.round, 10);
    const total = races.length;
    return {
        name: nextRace.raceName,
        date: raceDate,
        circuit: nextRace.Circuit?.circuitName || '',
        country: nextRace.Circuit?.Location?.country || '',
        sessions,
        round,
        total,
        isFinale: round === total,
        weekendStart: weekend.start,
        weekendEnd: weekend.end
    };
}

async function getLatestSession() {
    const liveData = await loadLiveData();
    if (liveData?.results?.length) {
        const driverMap = await loadDriverMap();
        return {
            sessionName: liveData.session_name || 'Session',
            raceName: liveData.meeting_name || liveData.location || 'Grand Prix',
            isRace: liveData.is_race || false,
            results: liveData.results.slice(0, 10).map(r => {
                const num = String(r.driver_number);
                const mapped = driverMap[num];
                return {
                    position: r.position,
                    driver: r.driver_code || mapped?.driver_code || r.driver_name?.split(' ').pop() || `#${num}`,
                    team: r.team || mapped?.team || 'Unknown',
                    time: r.best_lap_time || '',
                    fastestLap: false
                };
            }),
            fastestLap: null,
            live: false,
            cached: true
        };
    }
    
    if (!dataCache.qualifying) dataCache.qualifying = await loadLocalData('qualifying');
    if (!dataCache.results) dataCache.results = await loadLocalData('results');
    
    const standingsData = dataCache.drivers || await loadLocalData('drivers');
    const currentRound = parseInt(standingsData?.MRData?.StandingsTable?.StandingsLists?.[0]?.round) || 1;
    
    const raceData = dataCache.results?.MRData?.RaceTable?.Races?.[0];
    const raceRound = parseInt(dataCache.results?.MRData?.RaceTable?.round) || 0;
    const raceDate = raceData ? new Date(`${raceData.date}T${raceData.time || '23:59:59Z'}`) : null;
    const raceHappened = raceDate && raceDate < new Date();
    
    if (raceData?.Results && raceRound <= currentRound && raceHappened) {
        const fl = raceData.Results.find(r => r.FastestLap?.rank === '1');
        return {
            sessionName: 'Race',
            raceName: raceData.raceName,
            isRace: true,
            results: raceData.Results.slice(0, 10).map(r => ({
                position: parseInt(r.position),
                driver: r.Driver.code || `${r.Driver.givenName[0]}. ${r.Driver.familyName}`,
                team: r.Constructor.name,
                time: r.Time?.time || '-',
                fastestLap: r.FastestLap?.rank === '1'
            })),
            fastestLap: fl ? { driver: fl.Driver.code, time: fl.FastestLap?.Time?.time } : null,
            live: false
        };
    }
    
    const qualiRace = dataCache.qualifying?.MRData?.RaceTable?.Races?.[0];
    if (qualiRace?.QualifyingResults) {
        return {
            sessionName: 'Qualifying', raceName: qualiRace.raceName, isRace: false,
            results: qualiRace.QualifyingResults.slice(0, 10).map((r, i) => ({
                position: i + 1, driver: r.Driver.code || `${r.Driver.givenName[0]}. ${r.Driver.familyName}`,
                team: r.Constructor.name, time: r.Q3 || r.Q2 || r.Q1 || '-', fastestLap: false
            })),
            fastestLap: null, live: false
        };
    }
    return null;
}

function formatDate(date) {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(date) {
    const offset = -new Date().getTimezoneOffset() / 60;
    const offsetStr = offset >= 0 ? `UTC+${offset}` : `UTC${offset}`;
    const day = date.toLocaleDateString('en-US', { weekday: 'short' });
    const time = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${day} ${time} (${offsetStr})`;
}

function formatUTC(date) {
    const day = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const time = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });
    return `${day} ${time} UTC`;
}

function getTimeAgo(date) {
    const seconds = Math.floor((new Date() - date) / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

function getTeamBadgeClass(team) {
    const key = TEAM_COLORS[team] || 'default';
    return TEAM_BG_COLORS[key] || 'bg-gray-600';
}

function getPositionClass(pos) {
    if (pos === 1) return 'pos-1';
    if (pos === 2) return 'pos-2';
    if (pos === 3) return 'pos-3';
    return 'pos-n';
}

function renderDriverStandings(data) {
    const container = document.getElementById('driver-standings');
    if (!data?.standings?.length) {
        container.innerHTML = '<div class="text-center meta py-8">No standings available</div>';
        return;
    }
    
    let lastUpdatedHtml = '';
    if (data.lastUpdated) {
        const date = new Date(data.lastUpdated);
        lastUpdatedHtml = `<div class="mt-4 pt-3 text-right updated" title="${date.toLocaleString()}">Updated ${getTimeAgo(date)}</div>`;
    }
    
    container.innerHTML = data.standings.slice(0, 10).map(s => `
        <div class="standings-row">
            <div class="pos-badge ${getPositionClass(s.position)}">${s.position}</div>
            <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2">
                    <span class="font-semibold truncate">${s.driver}</span>
                    <span class="team-chip ${getTeamBadgeClass(s.team)}">${s.team.substring(0, 3).toUpperCase()}</span>
                    ${s.driver === 'ANT' && s.position === 1 ? '<span class="wdc-chip">WDC</span>' : ''}
                </div>
            </div>
            <div class="pts">${s.points}<span>pts</span></div>
        </div>
    `).join('') + lastUpdatedHtml;
}

function renderConstructorStandings(standings) {
    const container = document.getElementById('constructor-standings');
    if (!standings?.length) {
        container.innerHTML = '<div class="text-center meta py-8">No standings available</div>';
        return;
    }
    
    container.innerHTML = standings.slice(0, 10).map(s => `
        <div class="standings-row">
            <div class="pos-badge ${getPositionClass(s.position)}">${s.position}</div>
            <div class="flex-1 min-w-0">
                <span class="font-semibold truncate">${s.constructor}</span>
            </div>
            <div class="pts">${s.points}<span>pts</span></div>
        </div>
    `).join('');
}

function renderNextRace(race) {
    if (!race) {
        document.getElementById('next-race-name').textContent = 'No upcoming races';
        return;
    }
    document.getElementById('next-race-name').textContent = race.name;
    const roundEl = document.getElementById('next-race-round');
    if (roundEl) {
        const bits = [];
        if (race.round && race.total) bits.push(`Round ${race.round} of ${race.total}`);
        if (race.isFinale) bits.push('Last race of the season');
        if (race.weekendStart && race.weekendEnd) bits.push(formatWeekend(race.weekendStart, race.weekendEnd));
        roundEl.textContent = bits.join(' · ');
        roundEl.classList.toggle('is-finale', Boolean(race.isFinale));
    }
    document.getElementById('next-race-date').textContent = formatDate(race.date);
    document.getElementById('next-race-circuit').textContent = `📍 ${race.circuit}${race.country ? ', ' + race.country : ''}`;
    
    // Separate Race from other sessions
    const raceSession = race.sessions.find(s => s.name === 'Race');
    const otherSessions = race.sessions.filter(s => s.name !== 'Race');
    
    // Group sessions by day
    const sessionsByDay = {};
    otherSessions.forEach(s => {
        const day = s.date.toLocaleDateString('en-US', { weekday: 'short' });
        if (!sessionsByDay[day]) sessionsByDay[day] = [];
        sessionsByDay[day].push(s);
    });
    
    let html = '';
    
    // Render sessions grouped by day
    Object.entries(sessionsByDay).forEach(([day, sessions]) => {
        html += `
            <div class="mb-3">
                <div class="day-label">${day}</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    ${sessions.map(s => `
                        <div class="session-chip">
                            <span class="name">${s.name}</span>
                            <span class="local">${formatDateTime(s.date)}</span>
                            <span class="utc">${formatUTC(s.date)}</span>
                        </div>
                    `).join('')}
                </div>
            </div>`;
    });
    
    // Race - full width, prominent
    if (raceSession) {
        html += `
            <div class="race-highlight">
                <div class="kicker">Race</div>
                <span class="when">${formatDateTime(raceSession.date)}</span>
                <span class="utc">${formatUTC(raceSession.date)}</span>
            </div>`;
    }
    
    document.getElementById('session-times').innerHTML = html;
}
function renderLatestResults(data) {
    const header = document.getElementById('results-header');
    const tbody = document.getElementById('latest-results');
    
    if (!data) {
        header.textContent = 'No session results';
        tbody.innerHTML = '<tr><td colspan="3" class="py-8 text-center meta">Check back after a session</td></tr>';
        return;
    }
    
    const cacheBadge = data.cached ? '<span class="ml-2 px-2 py-0.5 text-[10px] team-chip bg-gray-600">Cached</span>' : '';
    header.innerHTML = `<span class="font-semibold">${data.sessionName}</span> — ${data.raceName}${cacheBadge}`;
    
    if (data.fastestLap) {
        header.innerHTML += ` <span class="ml-2 text-purple-400 text-xs"><span class="px-1.5 py-0.5 bg-purple-500 rounded text-white font-bold">FL</span> ${data.fastestLap.driver}</span>`;
    }
    
    tbody.innerHTML = data.results.map(r => `
        <tr>
            <td><div class="pos-badge ${getPositionClass(r.position)}">${r.position}</div></td>
            <td>
                <span class="font-medium">${r.driver}</span>
                ${r.fastestLap ? '<span class="ml-1 px-1.5 py-0.5 bg-purple-500 text-white text-[10px] font-bold">FL</span>' : ''}
                <span class="ml-2 team-chip ${getTeamBadgeClass(r.team)}">${r.team.substring(0, 3).toUpperCase()}</span>
            </td>
            <td class="time">${r.time || '-'}</td>
        </tr>
    `).join('');
}

function showError(container, message) {
    container.innerHTML = `<div class="text-center text-red-400 py-8">${message}</div>`;
}

async function loadAll() {
    try {
        const [driverStandings, constructorStandings, nextRace, latestSession] = await Promise.all([
            getDriverStandings().catch(e => ({ standings: [] })),
            getConstructorStandings().catch(e => []),
            getNextRace().catch(e => null),
            getLatestSession().catch(e => null)
        ]);
        
        renderDriverStandings(driverStandings);
        renderConstructorStandings(constructorStandings);
        renderNextRace(nextRace);
        renderLatestResults(latestSession);
        updateCountdown(nextRace);
        await renderSeasonCalendar();
    } catch (error) {
        console.error('Failed to load:', error);
        showError(document.getElementById('driver-standings'), 'Failed to load');
        showError(document.getElementById('constructor-standings'), 'Failed to load');
    }
}

function updateCountdown(race) {
    const countdownRace = document.getElementById('countdown-race');
    const countdownDays = document.getElementById('countdown-days');
    const countdownHours = document.getElementById('countdown-hours');
    const countdownMinutes = document.getElementById('countdown-minutes');
    const countdownSeconds = document.getElementById('countdown-seconds');
    
    if (!race || !countdownDays) return;
    const countdownLabel = document.querySelector('#countdown-banner .countdown-label');
    if (countdownLabel) countdownLabel.textContent = race.isFinale ? 'Last race' : 'Next race';
    if (countdownRace) countdownRace.textContent = race.name;
    
    function tick() {
        const diff = race.date - new Date();
        if (diff <= 0) {
            countdownDays.textContent = countdownHours.textContent = countdownMinutes.textContent = countdownSeconds.textContent = '00';
            return;
        }
        countdownDays.textContent = String(Math.floor(diff / 86400000)).padStart(2, '0');
        countdownHours.textContent = String(Math.floor((diff % 86400000) / 3600000)).padStart(2, '0');
        countdownMinutes.textContent = String(Math.floor((diff % 3600000) / 60000)).padStart(2, '0');
        countdownSeconds.textContent = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
        requestAnimationFrame(tick);
    }
    tick();
}


async function renderSeasonCalendar() {
    const list = document.getElementById('season-calendar');
    const summary = document.getElementById('calendar-summary');
    const title = document.getElementById('calendar-title');
    if (!list) return;

    const races = await getScheduleRaces();
    if (!races.length) {
        if (summary) summary.textContent = 'No races on the calendar yet.';
        list.innerHTML = '';
        return;
    }

    const season = races[0].season || String(new Date().getUTCFullYear());
    const total = races.length;
    if (title) title.textContent = `${season} Calendar`;

    const now = new Date();
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const rows = races.map(race => {
        const weekend = raceWeekend(race);
        const round = parseInt(race.round, 10);
        return {
            race,
            weekend,
            round,
            done: weekend.end < now,
            live: weekend.start <= now && now <= weekend.end,
            isFinale: round === total,
            sprint: Boolean(race.Sprint)
        };
    });

    const doneCount = rows.filter(row => row.done).length;
    const current = rows.find(row => row.live) || rows.find(row => !row.done);
    if (summary) {
        const left = total - doneCount;
        let where = 'The season is finished.';
        if (current) {
            const shortName = current.race.raceName.replace(' Grand Prix', '');
            const when = formatWeekend(current.weekend.start, current.weekend.end);
            if (current.isFinale && (current.live || !current.done)) {
                where = `${shortName}, ${when}, is the last race.`;
            } else if (current.live) {
                where = `${shortName} is this weekend, ${when}. Round ${current.round} of ${total}.`;
            } else {
                where = `Next is ${shortName}, ${when}. Round ${current.round} of ${total}.`;
            }
        }
        summary.textContent = `${total} races. ${doneCount} done, ${left} to go. ${where}`;
    }

    let html = '';
    let lastMonth = '';
    rows.forEach(row => {
        const monthKey = `${row.weekend.start.getUTCFullYear()}-${row.weekend.start.getUTCMonth()}`;
        if (monthKey !== lastMonth) {
            lastMonth = monthKey;
            html += `<div class="cal-month">${months[row.weekend.start.getUTCMonth()]}</div>`;
        }
        const classes = ['cal-row'];
        if (row.done) classes.push('is-done');
        if (row.live) classes.push('is-now');
        const tags = [];
        if (row.live) tags.push('<span class="cal-badge now">This weekend</span>');
        else if (current && row.round === current.round && !row.done) tags.push('<span class="cal-badge now">Next</span>');
        if (row.sprint) tags.push('<span class="cal-badge">Sprint</span>');
        if (row.isFinale) tags.push('<span class="cal-badge finale">Last race</span>');
        const place = [row.race.Circuit?.circuitName, row.race.Circuit?.Location?.country].filter(Boolean).join(' · ');
        html += `
            <div class="${classes.join(' ')}">
                <div class="cal-round">${String(row.round).padStart(2, '0')}</div>
                <div class="cal-when">${formatWeekend(row.weekend.start, row.weekend.end)}</div>
                <div class="cal-main">
                    <div class="cal-name">${row.race.raceName}</div>
                    <div class="cal-meta">${place}</div>
                </div>
                <div class="cal-tags">${tags.join('')}</div>
            </div>`;
    });
    list.innerHTML = html;
}

document.addEventListener('DOMContentLoaded', loadAll);
document.getElementById('season-year').textContent = `${new Date().getFullYear()} Season`;

// Pull to Refresh
(function() {
    const indicator = document.getElementById('pull-indicator');
    if (!indicator) return;
    
    let startY = 0;
    let currentY = 0;
    let pulling = false;
    let refreshing = false;
    const threshold = 80;
    
    function isAtTop() {
        return (window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0) <= 1;
    }
    
    document.addEventListener('touchstart', (e) => {
        if (!isAtTop() || refreshing) return;
        startY = e.touches[0].clientY;
        pulling = true;
    }, { passive: true });
    
    document.addEventListener('touchmove', (e) => {
        if (!pulling || refreshing) return;
        currentY = e.touches[0].clientY;
        const diff = Math.max(0, currentY - startY);
        
        if (diff > 0 && isAtTop()) {
            indicator.style.transform = `translateY(${Math.min(diff, threshold + 20)}px)`;
            indicator.style.opacity = Math.min(diff / threshold, 1);
            indicator.classList.toggle('rotate', diff >= threshold);
        }
    }, { passive: true });
    
    document.addEventListener('touchend', async (e) => {
        if (!pulling) return;
        pulling = false;
        
        const diff = currentY - startY;
        
        if (diff >= threshold && !refreshing) {
            refreshing = true;
            indicator.innerHTML = '<div class="animate-spin w-6 h-6 border-2 border-gray-600 border-t-ferrari rounded-full"></div>';
            
            try {
                dataCache = { drivers: null, constructors: null, schedule: null, qualifying: null, results: null, driverMap: null };
                await loadAll();
                await loadNews();
            } catch (err) {
                console.error('Refresh failed:', err);
            }
            
            setTimeout(() => {
                indicator.style.transform = '';
                indicator.style.opacity = '0';
                indicator.innerHTML = '<span class="text-2xl">↓</span>';
                refreshing = false;
            }, 300);
        } else {
            indicator.style.transform = '';
            indicator.style.opacity = '0';
        }
        
        startY = 0;
        currentY = 0;
    }, { passive: true });
})();
