#!/usr/bin/env node
/**
 * Update F1 data from Ergast API
 * Fetches: drivers standings, constructors standings, schedule, results, qualifying
 */

const fs = require('fs');
const path = require('path');

const YEAR = new Date().getFullYear();
const DATA_DIR = path.join(__dirname, '..', 'docs', 'data');

// API endpoints
const ERGAST_BASE = 'https://api.jolpi.ca/ergast';

async function fetchJSON(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    console.log(`Fetching: ${url}`);
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'simplef1stats/1.0 (results update)', 'Accept': 'application/json' }
    });
    if ((resp.status === 429 || resp.status === 403 || resp.status >= 500) && attempt < 5) {
      const wait = 2000 * (attempt + 1);
      console.log(`HTTP ${resp.status}, retry in ${wait}ms`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${url}`);
    }
    return resp.json();
  }
}

async function fetchWithRetry(url, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      return await fetchJSON(url);
    } catch (e) {
      console.log(`Attempt ${i + 1} failed: ${e.message}`);
      if (i < retries - 1) {
        await new Promise(r => setTimeout(r, 2000));
      } else {
        throw e;
      }
    }
  }
}

async function updateDriverStandings() {
  const data = await fetchWithRetry(`${ERGAST_BASE}/f1/${YEAR}/driverstandings.json`);
  const round = data?.MRData?.StandingsTable?.StandingsLists?.[0]?.round;
  
  if (round) {
    fs.writeFileSync(
      path.join(DATA_DIR, 'drivers.json'),
      JSON.stringify(data, null, 2)
    );
    console.log(`Updated driver standings (round ${round})`);
    return parseInt(round);
  }
  console.log('No driver standings update available');
  return 0;
}

async function updateConstructorStandings(round) {
  const data = await fetchWithRetry(`${ERGAST_BASE}/f1/${YEAR}/constructorstandings.json`);
  const dataRound = data?.MRData?.StandingsTable?.StandingsLists?.[0]?.round;
  
  if (dataRound) {
    fs.writeFileSync(
      path.join(DATA_DIR, 'constructors.json'),
      JSON.stringify(data, null, 2)
    );
    console.log(`Updated constructor standings (round ${dataRound})`);
  }
}

function toErgastStamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: d.toISOString().slice(0, 10),
    time: d.toISOString().slice(11, 19) + 'Z'
  };
}

function circuitId(meeting) {
  return String(meeting.circuit_short_name || meeting.location || 'circuit')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

async function buildOpenF1Schedule(year) {
  const meetings = await fetchJSON(`https://api.openf1.org/v1/meetings?year=${year}`);
  const races = (meetings || [])
    .filter((m) => /grand prix/i.test(m.meeting_name || '') && !m.is_cancelled)
    .sort((a, b) => new Date(a.date_start) - new Date(b.date_start));

  const built = [];
  for (let i = 0; i < races.length; i++) {
    const meeting = races[i];
    const sessions = await fetchJSON(`https://api.openf1.org/v1/sessions?meeting_key=${meeting.meeting_key}`);
    if (!sessions?.length) {
      throw new Error(`No OpenF1 sessions for ${meeting.meeting_name}`);
    }
    const byName = {};
    for (const session of sessions) byName[session.session_name] = session;
    const raceSession = byName.Race;
    if (!raceSession) throw new Error(`No race session for ${meeting.meeting_name}`);

    const race = {
      season: String(year),
      round: String(i + 1),
      raceName: meeting.meeting_name,
      Circuit: {
        circuitId: circuitId(meeting),
        circuitName: meeting.circuit_short_name || meeting.location || meeting.meeting_name,
        Location: {
          locality: meeting.location || '',
          country: meeting.country_name || ''
        }
      },
      date: toErgastStamp(raceSession.date_start).date,
      time: toErgastStamp(raceSession.date_start).time
    };

    const names = {
      'Practice 1': 'FirstPractice',
      'Practice 2': 'SecondPractice',
      'Practice 3': 'ThirdPractice',
      'Qualifying': 'Qualifying',
      'Sprint Qualifying': 'SprintQualifying',
      'Sprint': 'Sprint'
    };
    for (const [name, key] of Object.entries(names)) {
      if (byName[name]) race[key] = toErgastStamp(byName[name].date_start);
    }
    built.push(race);
    await new Promise((r) => setTimeout(r, 700));
  }

  return {
    MRData: {
      xmlns: '',
      series: 'f1',
      url: `https://api.openf1.org/v1/meetings?year=${year}`,
      limit: String(built.length),
      offset: '0',
      total: String(built.length),
      RaceTable: { season: String(year), Races: built }
    }
  };
}

async function updateSchedule() {
  const data = await fetchWithRetry(`${ERGAST_BASE}/f1/${YEAR}.json`);
  const races = data?.MRData?.RaceTable?.Races || [];

  if (races.length > 0) {
    fs.writeFileSync(
      path.join(DATA_DIR, `schedule_${YEAR}.json`),
      JSON.stringify(data, null, 2) + '\n'
    );
  }

  const last = races[races.length - 1];
  const seasonOver = Boolean(last) && new Date(`${last.date}T${last.time || '23:59:59Z'}`) <= new Date();
  let publicSchedule = data;

  if (seasonOver) {
    const nextYear = YEAR + 1;
    let next = null;
    try {
      const jolpi = await fetchWithRetry(`${ERGAST_BASE}/f1/${nextYear}.json`);
      if (jolpi?.MRData?.RaceTable?.Races?.length) next = jolpi;
    } catch (e) {
      console.log(`No Jolpica schedule for ${nextYear}: ${e.message}`);
    }
    if (!next) {
      next = await buildOpenF1Schedule(nextYear);
      console.log(`Built ${nextYear} calendar from OpenF1 (${next.MRData.RaceTable.Races.length} races)`);
    }
    if (next?.MRData?.RaceTable?.Races?.length) publicSchedule = next;
  }

  const published = publicSchedule?.MRData?.RaceTable?.Races || [];
  if (published.length > 0) {
    fs.writeFileSync(
      path.join(DATA_DIR, 'schedule.json'),
      JSON.stringify(publicSchedule, null, 2) + '\n'
    );
    console.log(`Updated schedule (${published.length} races, season ${publicSchedule.MRData.RaceTable.season})`);
  }
}

async function updateResults(round) {
  if (round < 1) return;
  
  const data = await fetchWithRetry(`${ERGAST_BASE}/f1/${YEAR}/${round}/results.json?limit=100`);
  const race = data?.MRData?.RaceTable?.Races?.[0];
  
  if (race) {
    fs.writeFileSync(
      path.join(DATA_DIR, 'results.json'),
      JSON.stringify(data, null, 2)
    );
    console.log(`Updated results for ${race.raceName}`);
  }
}

function resortStandings(rows) {
  rows.sort((a, b) => {
    const pts = Number(b.points) - Number(a.points);
    if (pts) return pts;
    const wins = Number(b.wins) - Number(a.wins);
    if (wins) return wins;
    return Number(a.position) - Number(b.position);
  });
  rows.forEach((row, i) => {
    const pos = String(i + 1);
    row.position = pos;
    row.positionText = pos;
  });
}

async function applyPendingSprintPoints() {
  const driversPath = path.join(DATA_DIR, 'drivers.json');
  const constructorsPath = path.join(DATA_DIR, 'constructors.json');
  const yearSchedule = path.join(DATA_DIR, `schedule_${YEAR}.json`);
  const schedulePath = fs.existsSync(yearSchedule) ? yearSchedule : path.join(DATA_DIR, 'schedule.json');
  const driverData = JSON.parse(fs.readFileSync(driversPath, 'utf8'));
  const constructorData = JSON.parse(fs.readFileSync(constructorsPath, 'utf8'));
  const schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));

  const driverList = driverData?.MRData?.StandingsTable?.StandingsLists?.[0];
  const constructorList = constructorData?.MRData?.StandingsTable?.StandingsLists?.[0];
  const races = schedule?.MRData?.RaceTable?.Races || [];
  if (!driverList || !constructorList) return;

  const standingsRound = parseInt(driverList.round, 10);
  const now = new Date();
  const pendingRaces = races.filter((race) => {
    const round = parseInt(race.round, 10);
    if (round <= standingsRound) return false;
    const raceDate = new Date(`${race.date}T${race.time || '23:59:59Z'}`);
    return raceDate.getTime() <= now.getTime() + 36 * 60 * 60 * 1000;
  });
  if (!pendingRaces.length) return;

  const meetings = await fetchJSON(`https://api.openf1.org/v1/meetings?year=${YEAR}`);
  let applied = false;

  for (const race of pendingRaces) {
    const meeting = meetings.find((m) => m.meeting_name === race.raceName)
      || meetings.find((m) => race.raceName.startsWith(m.meeting_name));
    if (!meeting) {
      console.log(`No OpenF1 meeting for ${race.raceName}`);
      continue;
    }

    const sessions = await fetchJSON(`https://api.openf1.org/v1/sessions?meeting_key=${meeting.meeting_key}`);
    const sprint = sessions.find((s) => s.session_name === 'Sprint' || s.session_type === 'Sprint');
    if (!sprint || new Date(sprint.date_end) > now) {
      console.log(`Sprint not complete for ${race.raceName}`);
      continue;
    }

    const [results, drivers] = await Promise.all([
      fetchJSON(`https://api.openf1.org/v1/session_result?session_key=${sprint.session_key}`),
      fetchJSON(`https://api.openf1.org/v1/drivers?session_key=${sprint.session_key}`)
    ]);

    const codeByNumber = {};
    for (const driver of drivers) codeByNumber[driver.driver_number] = driver.name_acronym;

    const pointsByCode = {};
    for (const result of results) {
      const pts = Number(result.points) || 0;
      if (!pts) continue;
      const code = codeByNumber[result.driver_number];
      if (!code) throw new Error(`No driver code for car ${result.driver_number}`);
      pointsByCode[code] = (pointsByCode[code] || 0) + pts;
    }
    if (!Object.keys(pointsByCode).length) continue;

    const constructorById = {};
    for (const row of constructorList.ConstructorStandings) {
      constructorById[row.Constructor.constructorId] = row;
    }

    for (const [code, pts] of Object.entries(pointsByCode)) {
      const row = driverList.DriverStandings.find((s) => s.Driver.code === code);
      if (!row) throw new Error(`Sprint points for ${code} but driver is missing from standings`);
      row.points = String(Number(row.points) + pts);
      const ctorId = row.Constructors?.[0]?.constructorId;
      if (!constructorById[ctorId]) throw new Error(`No constructor standings row for ${code}`);
      constructorById[ctorId].points = String(Number(constructorById[ctorId].points) + pts);
      console.log(`Sprint points: ${code} +${pts}`);
    }

    resortStandings(driverList.DriverStandings);
    resortStandings(constructorList.ConstructorStandings);
    const updatedAt = new Date().toISOString();
    driverData.lastUpdated = updatedAt;
    constructorData.lastUpdated = updatedAt;
    applied = true;
    console.log(`Applied sprint points for ${race.raceName} (standings still through round ${standingsRound})`);
  }

  if (applied) {
    fs.writeFileSync(driversPath, JSON.stringify(driverData, null, 2) + '\n');
    fs.writeFileSync(constructorsPath, JSON.stringify(constructorData, null, 2) + '\n');
  }
}

function lastValue(value) {
  if (Array.isArray(value)) {
    for (let i = value.length - 1; i >= 0; i--) {
      if (value[i] != null) return value[i];
    }
    return null;
  }
  return value ?? null;
}

function pointsClose(a, b) {
  return Math.abs(Number(a) - Number(b)) < 0.5;
}

function formatRaceClock(seconds) {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const secStr = secs.toFixed(3).padStart(6, '0');
  if (hours > 0) return `${hours}:${String(mins).padStart(2, '0')}:${secStr}`;
  return `${mins}:${secStr}`;
}

function resultTime(result) {
  const gap = lastValue(result.gap_to_leader);
  const duration = lastValue(result.duration);
  if (result.position === 1 && typeof duration === 'number') return formatRaceClock(duration);
  if (typeof gap === 'string' && gap.trim()) return gap.trim();
  if (typeof gap === 'number' && gap > 0) return `+${gap.toFixed(3)}`;
  return null;
}

async function pointsByCode(year, round) {
  if (round < 1) return {};
  const data = await fetchWithRetry(`${ERGAST_BASE}/f1/${year}/${round}/driverstandings.json`);
  const rows = data?.MRData?.StandingsTable?.StandingsLists?.[0]?.DriverStandings || [];
  const map = {};
  for (const row of rows) map[row.Driver.code] = Number(row.points);
  return map;
}

function addPoints(driverList, constructorList, pointsByCodeMap, winnerCode) {
  const constructorById = {};
  for (const row of constructorList.ConstructorStandings) {
    constructorById[row.Constructor.constructorId] = row;
  }

  for (const [code, pts] of Object.entries(pointsByCodeMap)) {
    if (!pts) continue;
    const row = driverList.DriverStandings.find((s) => s.Driver.code === code);
    if (!row) throw new Error(`Points for ${code} but that driver is missing from standings`);
    row.points = String(Number(row.points) + pts);
    const ctorId = row.Constructors?.[0]?.constructorId;
    if (!constructorById[ctorId]) throw new Error(`No constructor standings row for ${code}`);
    constructorById[ctorId].points = String(Number(constructorById[ctorId].points) + pts);
    console.log(`Race points: ${code} +${pts}`);
  }

  if (winnerCode) {
    const winner = driverList.DriverStandings.find((s) => s.Driver.code === winnerCode);
    if (!winner) throw new Error(`Race winner ${winnerCode} is missing from standings`);
    winner.wins = String(Number(winner.wins) + 1);
    const ctorId = winner.Constructors?.[0]?.constructorId;
    const ctor = constructorList.ConstructorStandings.find((s) => s.Constructor.constructorId === ctorId);
    if (!ctor) throw new Error(`No constructor row for winner ${winnerCode}`);
    ctor.wins = String(Number(ctor.wins) + 1);
    console.log(`Race win: ${winnerCode}`);
  }

  resortStandings(driverList.DriverStandings);
  resortStandings(constructorList.ConstructorStandings);
}

function writeOpenF1Results(race, session, sessionResults, openDrivers, driverList) {
  const byNumber = {};
  for (const driver of openDrivers) byNumber[driver.driver_number] = driver;
  const byCode = {};
  for (const row of driverList.DriverStandings) byCode[row.Driver.code] = row;

  const sorted = [...sessionResults].sort((a, b) => {
    const pa = a.position == null ? 999 : a.position;
    const pb = b.position == null ? 999 : b.position;
    if (pa !== pb) return pa - pb;
    return (b.number_of_laps || 0) - (a.number_of_laps || 0);
  });

  const Results = sorted.map((result, index) => {
    const info = byNumber[result.driver_number] || {};
    const standing = byCode[info.name_acronym];
    const driver = standing?.Driver || {
      code: info.name_acronym || '',
      permanentNumber: String(result.driver_number),
      givenName: info.first_name || '',
      familyName: info.last_name || ''
    };
    const constructor = standing?.Constructors?.[0] || { name: info.team_name || 'Unknown' };
    const classified = result.position != null && !result.dnf && !result.dns && !result.dsq;
    const row = {
      number: String(result.driver_number),
      position: classified ? String(result.position) : String(index + 1),
      positionText: result.dsq ? 'D' : (result.dnf || result.dns ? 'R' : String(result.position || index + 1)),
      points: String(Number(result.points) || 0),
      Driver: driver,
      Constructor: constructor,
      laps: String(result.number_of_laps || 0),
      status: result.dsq ? 'Disqualified' : result.dns ? 'Did not start' : result.dnf ? 'Retired' : 'Finished'
    };
    const time = resultTime(result);
    if (time) row.Time = { time };
    return row;
  });

  const payload = {
    MRData: {
      xmlns: '',
      series: 'f1',
      url: `https://api.openf1.org/v1/session_result?session_key=${session.session_key}`,
      limit: String(Results.length),
      offset: '0',
      total: String(Results.length),
      RaceTable: {
        season: String(YEAR),
        round: String(race.round),
        Races: [{
          season: String(YEAR),
          round: String(race.round),
          raceName: race.raceName,
          Circuit: race.Circuit,
          date: race.date,
          time: race.time,
          Results
        }]
      }
    }
  };
  fs.writeFileSync(path.join(DATA_DIR, 'results.json'), JSON.stringify(payload, null, 2) + '\n');
  console.log(`Updated results for ${race.raceName} from OpenF1`);
}

async function sessionPoints(session) {
  const [results, drivers] = await Promise.all([
    fetchJSON(`https://api.openf1.org/v1/session_result?session_key=${session.session_key}`),
    fetchJSON(`https://api.openf1.org/v1/drivers?session_key=${session.session_key}`)
  ]);
  if (!results?.length || !drivers?.length) return null;
  const codeByNumber = {};
  for (const driver of drivers) codeByNumber[driver.driver_number] = driver.name_acronym;
  const points = {};
  let total = 0;
  let winner = null;
  for (const result of results) {
    const pts = Number(result.points) || 0;
    const code = codeByNumber[result.driver_number];
    if (!code) throw new Error(`No driver code for car ${result.driver_number}`);
    if (pts) {
      points[code] = (points[code] || 0) + pts;
      total += pts;
    }
    if (result.position === 1 && session.session_name === 'Race') winner = code;
  }
  return { results, drivers, points, total, winner };
}

async function applyMissingRacePoints() {
  const driversPath = path.join(DATA_DIR, 'drivers.json');
  const constructorsPath = path.join(DATA_DIR, 'constructors.json');
  const yearSchedule = path.join(DATA_DIR, `schedule_${YEAR}.json`);
  const schedulePath = fs.existsSync(yearSchedule) ? yearSchedule : path.join(DATA_DIR, 'schedule.json');
  const driverData = JSON.parse(fs.readFileSync(driversPath, 'utf8'));
  const constructorData = JSON.parse(fs.readFileSync(constructorsPath, 'utf8'));
  const schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
  const driverList = driverData?.MRData?.StandingsTable?.StandingsLists?.[0];
  const constructorList = constructorData?.MRData?.StandingsTable?.StandingsLists?.[0];
  const races = schedule?.MRData?.RaceTable?.Races || [];
  if (!driverList || !constructorList || !races.length) return;

  const meetings = await fetchJSON(`https://api.openf1.org/v1/meetings?year=${YEAR}`);
  if (!meetings?.length) return;

  let applied = false;
  let latestStamp = null;
  const now = new Date();

  for (const race of races) {
    const raceStart = new Date(`${race.date}T${race.time || '23:59:59Z'}`);
    if (raceStart > now) continue;

    const published = await fetchWithRetry(`${ERGAST_BASE}/f1/${YEAR}/${race.round}/results.json?limit=5`);
    if (published?.MRData?.RaceTable?.Races?.[0]?.Results?.length) continue;

    const meeting = meetings.find((m) => m.meeting_name === race.raceName)
      || meetings.find((m) => race.raceName.startsWith(m.meeting_name));
    if (!meeting) {
      console.log(`No OpenF1 meeting for ${race.raceName}`);
      continue;
    }

    const sessions = await fetchJSON(`https://api.openf1.org/v1/sessions?meeting_key=${meeting.meeting_key}`);
    const raceSession = sessions?.find((s) => s.session_name === 'Race');
    const sprintSession = sessions?.find((s) => s.session_name === 'Sprint');
    if (!raceSession || new Date(raceSession.date_end) > now) {
      console.log(`Race not complete for ${race.raceName}`);
      continue;
    }

    const racePoints = await sessionPoints(raceSession);
    if (!racePoints?.total) {
      console.log(`No OpenF1 race points for ${race.raceName}`);
      continue;
    }
    let sprintPoints = null;
    if (sprintSession && new Date(sprintSession.date_end) <= now) {
      sprintPoints = await sessionPoints(sprintSession);
    }

    const previous = await pointsByCode(YEAR, parseInt(race.round, 10) - 1);
    let gained = 0;
    for (const row of driverList.DriverStandings) {
      gained += Number(row.points) - (previous[row.Driver.code] || 0);
    }
    const sprintTotal = sprintPoints?.total || 0;
    const raceTotal = racePoints.total;
    console.log(`${race.raceName}: standings gained ${gained}, OpenF1 sprint ${sprintTotal}, race ${raceTotal}`);

    const chunks = [];
    if (pointsClose(gained, sprintTotal + raceTotal) || (pointsClose(gained, raceTotal) && !sprintTotal)) {
      console.log(`${race.raceName} points already in standings`);
      continue;
    }
    if (pointsClose(gained, sprintTotal) && raceTotal) {
      chunks.push(racePoints);
    } else if (pointsClose(gained, 0)) {
      if (sprintTotal) chunks.push(sprintPoints);
      chunks.push(racePoints);
    } else {
      throw new Error(`Standings delta ${gained} for ${race.raceName} does not match OpenF1`);
    }

    for (const chunk of chunks) {
      const countWin = chunk === racePoints;
      addPoints(driverList, constructorList, chunk.points, countWin ? chunk.winner : null);
    }
    driverList.round = String(race.round);
    constructorList.round = String(race.round);
    latestStamp = raceSession.date_end;
    writeOpenF1Results(race, raceSession, racePoints.results, racePoints.drivers, driverList);
    applied = true;
  }

  if (applied) {
    driverData.lastUpdated = latestStamp;
    constructorData.lastUpdated = latestStamp;
    fs.writeFileSync(driversPath, JSON.stringify(driverData, null, 2) + '\n');
    fs.writeFileSync(constructorsPath, JSON.stringify(constructorData, null, 2) + '\n');
    console.log('Applied missing race points from OpenF1');
  }
}

async function updateQualifying(round) {
  if (round < 1) return;
  
  const data = await fetchWithRetry(`${ERGAST_BASE}/f1/${YEAR}/${round}/qualifying.json`);
  const race = data?.MRData?.RaceTable?.Races?.[0];
  
  if (race) {
    fs.writeFileSync(
      path.join(DATA_DIR, 'qualifying.json'),
      JSON.stringify(data, null, 2)
    );
    console.log(`Updated qualifying for ${race.raceName}`);
  }
}

async function main() {
  console.log(`Updating F1 data for ${YEAR}...`);
  console.log(`Data directory: ${DATA_DIR}`);
  
  // Ensure data directory exists
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  
  try {
    // Update standings first to get current round
    const round = await updateDriverStandings();
    
    // Update other data in parallel
    await Promise.all([
      updateConstructorStandings(round),
      updateSchedule(),
    ]);
    
    // Jolpica often lags sprint points until after the grand prix.
    await applyPendingSprintPoints();

    // Update race results based on current round
    await updateResults(round);
    await updateQualifying(round);

    // Jolpica can bump the standings round before the race result exists.
    await applyMissingRacePoints();
    
    console.log('✅ F1 data update complete!');
  } catch (e) {
    console.error('❌ Update failed:', e.message);
    process.exit(1);
  }
}

main();
