import { saveFieldToFirebase, loadFieldFromFirebase, listenFieldFromFirebase } from './firebase-config.js';
import { ic, withIcon, stripEmoji } from './icons.js';

// ===================================
// CONFIGURACIÓN
// ===================================
const teamMembers = [
    'Mónica Murillo',
    'Alejandra Murillo',
    'Stephanie Gutierrez',
    'Diana Calderon',
    'Daniela Rodriguez',
    'Sofia Calderon',
    'Alisson Elizondo'
];

export const eventTypes = [
    // Colores basados en la plantilla Stryker 2026, separados para que no se confundan:
    // familias distintas (azul, rojo, morado, bronce, verde azulado, oro, naranja, celeste, carbón, rosado)
    // Colores originales; solo se movieron los que se parecían entre sí
    { key: 'curso',            label: '📚 Curso',              color: '#3A9E26' },  // verde (original)
    { key: 'sick_day',         label: '🤒 Sick Day',           color: '#FF9E9E' },  // rosa salmón (original)
    { key: 'vacaciones',       label: '✈️ Vacaciones',         color: '#8B5CF6' },  // violeta (original)
    { key: 'meeting_externo',  label: '🤝 Meeting ',           color: '#AF6D04' },  // bronce (para no chocar con el dorado de Out of US)
    { key: 'minuta',           label: '📝 Minuta',             color: '#3B82F6' },  // azul (antes celeste, se confundía con Custom Statements)
    { key: 'meeting_leader',   label: '👑 Meeting Leader',     color: '#D946EF' },  // fucsia (original)
    { key: 'cumpleanos',       label: '🎂 Cumpleaños',         color: '#F97316' },  // naranja (original)
    { key: 'custom_statement', label: '💬 Custom Statements',  color: '#14B8A6' },  // turquesa (original)
    { key: 'termination',      label: '🚪 Termination',        color: '#DC2626' },  // rojo (original)
    { key: 'out_of_us',        label: '🌎 OUS List',            color: '#EDB42E', text: '#FFFFFF' },  // amarillo dorado claro con letra blanca
    { key: 'holiday',          label: '🏖️ Holiday',            color: '#F3A6C4' },  // rosado claro (fondo del día)
    { key: 'working_holiday',  label: '💼 Working Holiday',    color: '#D6457F' },  // rosado fuerte
    { key: 'otro',             label: '📌 Otro',               color: '#6B7280' },  // gris (original)
];

const DAY_NAMES_SHORT = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
const DAY_NAMES_FULL  = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
const MONTH_NAMES     = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                          'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const HOUR_START = 5;
const HOUR_END   = 20;

// ===================================
// ESTADO
// ===================================
let calendarState = {
    currentYear:  new Date().getFullYear(),
    currentMonth: new Date().getMonth(),
    events: []
};

let isLoadingFromFirebase = false;
let hasInitialized        = false;

// ===================================
// INICIALIZACIÓN
// ===================================
export function initCalendarioSection() {
    console.log('🚀 Iniciando sección CALENDARIO...');
    renderCalendar();
    renderUpcomingEvents();
    setupCalendarNavigation();
    if (!hasInitialized) {
        hasInitialized = true;
        loadCalendarData();
    }
}

// ===================================
// API PÚBLICA
// ===================================
export function getPersonEventsToday(fullName) {
    return getEventsForDate(getTodayStr()).filter(ev => ev.persons.includes(fullName));
}
export function getTodayEvents() {
    return getEventsForDate(getTodayStr());
}

/** Carga los eventos al abrir la app (para cumpleaños de hoy y estado del equipo) */
export function preloadCalendar(callback) {
    if (!hasInitialized) {
        hasInitialized = true;
        loadCalendarData(callback);
    } else if (callback) {
        callback(getTodayEvents());
    }
}

/** Ocurrencias concretas de eventos entre dos fechas 'YYYY-MM-DD' (incluye recurrentes) */
export function getOccurrencesInRange(startStr, endStr) {
    const out = [];
    const cur = new Date(startStr + 'T12:00:00');
    const end = new Date(endStr + 'T12:00:00');
    while (cur <= end) {
        const ds = `${cur.getFullYear()}-${pad(cur.getMonth()+1)}-${pad(cur.getDate())}`;
        calendarState.events.forEach(ev => {
            if (eventOccursOnDate(ev, ds)) out.push({ ...normalizeEvent(ev), _dateKey: ds });
        });
        cur.setDate(cur.getDate() + 1);
    }
    return out;
}

/** Avisar a otros módulos (tareas, inicio) cuando cambian los eventos */
const changeListeners = [];
export function onCalendarChange(cb) { changeListeners.push(cb); }

/** Personas con cumpleaños hoy */
export function getTodayBirthdays() {
    return getTodayEvents().filter(ev => ev.type === 'cumpleanos');
}

// ===================================
// LÓGICA DE RECURRENCIA
// ===================================
function eventOccursOnDate(ev, dateStr) {
    if (!ev.recurrence) return ev.date === dateStr;
    if (dateStr < ev.date) return false;
    if (ev.recurrence.endDate && dateStr > ev.recurrence.endDate) return false;
    if (ev.recurrence.type === 'daily') return true;
    if (ev.recurrence.type === 'weekly') {
        const dow = new Date(dateStr + 'T12:00:00').getDay();
        return ev.recurrence.days.includes(dow);
    }
    return false;
}

function getEventsForDate(dateStr) {
    return calendarState.events
        .filter(ev => eventOccursOnDate(ev, dateStr))
        .map(normalizeEvent);
}

// ===================================
// NORMALIZACIÓN
// ===================================
// Reconoce "OUS List" (Out of US List) aunque esté guardado con otro nombre de tipo
// (por ejemplo 'ous', 'ous_list', 'out_of_us_list', 'outOfUS', o 'otro' con la nota "OUS list")
const OUT_OF_US_RE = /out[\s_-]*(of)?[\s_-]*(the)?[\s_-]*us|(^|[^a-z])ous([^a-z]|$)|ous[\s_-]*list/i;
function resolveType(ev) {
    const t = String(ev.type || '');
    if (t === 'out_of_us') return t;
    if (OUT_OF_US_RE.test(t)) return 'out_of_us';
    if ((t === 'otro' || !eventTypes.some(x => x.key === t)) &&
        (OUT_OF_US_RE.test(ev.note || '') || OUT_OF_US_RE.test(ev.label || ''))) return 'out_of_us';
    return t;
}

function normalizeEvent(ev) {
    const n = { ...ev };
    n.type = resolveType(n);
    if (typeof n.person === 'string') { n.persons = [n.person]; delete n.person; }
    if (!n.persons)    n.persons    = [];
    if (!n.startTime)  n.startTime  = '';
    if (!n.endTime)    n.endTime    = '';
    if (n.allDay === undefined) n.allDay = !n.startTime;
    if (!n.recurrence) n.recurrence = null;
    return n;
}

// ===================================
// HELPERS
// ===================================
function getTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}
function pad(n) { return String(n).padStart(2,'0'); }
function formatDisplayDate(ds) {
    const [y,m,d] = ds.split('-');
    return `${parseInt(d)} ${MONTH_NAMES[parseInt(m)-1]} ${y}`;
}
function formatTimeRange(ev) {
    if (ev.allDay || !ev.startTime) return 'Todo el día';
    return ev.endTime ? `${ev.startTime} – ${ev.endTime}` : ev.startTime;
}
function timeToMinutes(t) {
    if (!t) return 0;
    const [h,m] = t.split(':').map(Number);
    return h*60+m;
}

// ===================================
// FIREBASE
// ===================================
let isSyncingFromFirebase = false;

function loadCalendarData(onLoaded) {
    // 1. Carga inicial
    loadFieldFromFirebase('calendarEvents', (data) => {
        if (Array.isArray(data)) {
            calendarState.events = data.map(normalizeEvent);
            console.log('✅ Eventos cargados:', calendarState.events.length);
        }
        renderCalendar();
        renderUpcomingEvents();
        if (onLoaded) onLoaded(getTodayEvents());
    });

    // 2. Escuchar cambios en tiempo real (otros usuarios)
    listenFieldFromFirebase('calendarEvents', (data) => {
        if (isSyncingFromFirebase) return;
        isSyncingFromFirebase = true;
        if (Array.isArray(data)) {
            calendarState.events = data.map(normalizeEvent);
            renderCalendar();
            renderUpcomingEvents();
        }
        setTimeout(() => { isSyncingFromFirebase = false; }, 200);
    });
}

function saveCalendarData() {
    // Marcar como "yo estoy guardando" para ignorar el eco del listener
    isSyncingFromFirebase = true;
    saveFieldToFirebase('calendarEvents', calendarState.events);
    setTimeout(() => { isSyncingFromFirebase = false; }, 500);
}

// ===================================
// CONTRASTE: texto oscuro sobre colores claros (oro, rosado claro)
// ===================================
export function textOn(hex = '#6B7280') {
    const h = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
        .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return L > 0.45 ? '#2B2E2D' : '#FFFFFF';
}

// ===================================
// LEYENDA (se genera desde eventTypes)
// ===================================
function renderLegend() {
    const el = document.getElementById('calLegend');
    if (!el) return;
    el.innerHTML = eventTypes.map(t =>
        `<span class="cal-legend-item"><span class="cal-legend-dot" style="background:${t.color}"></span>${stripEmoji(t.label).trim()}</span>`
    ).join('');
}

// ===================================
// RENDERIZAR CALENDARIO MENSUAL
// ===================================
function renderCalendar() {
    const calGrid      = document.getElementById('calendarMainGrid');
    const monthDisplay = document.getElementById('calendarMonthDisplay');
    if (!calGrid || !monthDisplay) return;

    const { currentYear: year, currentMonth: month } = calendarState;
    monthDisplay.textContent = `${MONTH_NAMES[month]} ${year}`;

    const firstDOW    = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today       = new Date();

    calGrid.innerHTML = '';
    renderLegend();

    DAY_NAMES_SHORT.forEach(name => {
        const h = document.createElement('div');
        h.className = 'cal-header-cell';
        h.textContent = name;
        calGrid.appendChild(h);
    });

    for (let i = 0; i < firstDOW; i++) {
        const e = document.createElement('div');
        e.className = 'cal-cell cal-cell--empty';
        e.style.minHeight = '120px';
        calGrid.appendChild(e);
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${year}-${pad(month+1)}-${pad(day)}`;
        const isToday = today.getFullYear()===year && today.getMonth()===month && today.getDate()===day;

        const cell = document.createElement('div');
        cell.className = 'cal-cell' + (isToday ? ' cal-cell--today' : '');
        cell.style.minHeight = '120px';   // celdas más altas para que quepan bien las etiquetas
        cell.style.gap = '3px';

        const num = document.createElement('span');
        num.className = 'cal-day-num';
        num.textContent = day;
        cell.appendChild(num);

        const dayEvents = getEventsForDate(dateStr).sort((a,b) => {
            if (a.allDay && !b.allDay) return -1;
            if (!a.allDay && b.allDay) return  1;
            return timeToMinutes(a.startTime) - timeToMinutes(b.startTime);
        });

        // Holiday y cumpleaños pintan la celda completa
        const isHoliday  = dayEvents.some(ev => ev.type === 'holiday');
        const birthdays  = dayEvents.filter(ev => ev.type === 'cumpleanos');
        if (isHoliday) cell.classList.add('cal-cell--holiday');
        if (birthdays.length) {
            cell.classList.add('cal-cell--birthday');
            const cake = document.createElement('span');
            cake.className = 'cal-cake';
            cake.title = 'Cumpleaños: ' + birthdays.flatMap(b => b.persons).join(', ');
            cake.innerHTML = ic('cake');
            cell.appendChild(cake);
        }

        // Las insignias muestran todo menos el holiday en sí (ese va como etiqueta abajo)
        const badgeEvents = dayEvents.filter(ev => ev.type !== 'holiday');

        badgeEvents.slice(0,3).forEach(ev => {
            const evType = eventTypes.find(t => t.key === ev.type);
            const badge  = document.createElement('div');
            badge.className = 'cal-event-badge';
            badge.style.background = evType?.color || '#6B7280';
            // Letra blanca en todas las etiquetas; en los colores claros lleva una sombra leve para que se lea
            badge.style.color = '#FFFFFF';
            if (textOn(evType?.color || '#6B7280') !== '#FFFFFF') badge.style.textShadow = '0 1px 1px rgba(0,0,0,.28)';
            // Tamaño y grosor directo en la etiqueta para que se lea igual sin importar el CSS
            Object.assign(badge.style, {
                fontSize: '0.76rem',
                fontWeight: '500',
                lineHeight: '1.4',
                padding: '2px 7px',
                borderRadius: '6px',
                letterSpacing: '0.01em'
            });
            const timeLabel = (!ev.allDay && ev.startTime) ? `${ev.startTime} ` : '';
            const recIcon   = ev.recurrence ? ` ${ic('repeat')}` : '';
            badge.innerHTML = `${timeLabel}${ev.persons.map(p=>p.split(' ')[0]).join(', ')}${recIcon}`;
            badge.title = `${ev.persons.join(', ')} | ${stripEmoji(evType?.label||ev.type)} | ${formatTimeRange(ev)}${ev.note?' | '+ev.note:''}`;
            cell.appendChild(badge);
        });

        if (badgeEvents.length > 3) {
            const more = document.createElement('div');
            more.className = 'cal-more';
            more.textContent = `+${badgeEvents.length-3} más`;
            cell.appendChild(more);
        }

        if (isHoliday) {
            const hol = dayEvents.find(ev => ev.type === 'holiday');
            const tag = document.createElement('div');
            tag.className = 'cal-holiday-tag';
            tag.innerHTML = `<span>Holiday</span>`;
            if (hol?.note) tag.title = hol.note;
            cell.appendChild(tag);
        }

        cell.addEventListener('click', () => openDayModal(dateStr));
        calGrid.appendChild(cell);
    }
}

// ===================================
// PRÓXIMOS EVENTOS (agrupados por semana)
// ===================================
function getWeekKey(dateStr) {
    // Devuelve 'YYYY-WNN' y el lunes de esa semana
    const d   = new Date(dateStr + 'T12:00:00');
    const dow = d.getDay();
    const monday = new Date(d);
    monday.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const key   = `${monday.getFullYear()}-${pad(monday.getMonth()+1)}-${pad(monday.getDate())}`;
    return { key, monday, sunday };
}

function getWeekLabel(monday, sunday, todayStr) {
    const mondayStr = `${monday.getFullYear()}-${pad(monday.getMonth()+1)}-${pad(monday.getDate())}`;
    const isThisWeek = mondayStr <= todayStr && todayStr <= `${sunday.getFullYear()}-${pad(sunday.getMonth()+1)}-${pad(sunday.getDate())}`;
    const mondayLabel = `${parseInt(pad(monday.getDate()))} ${MONTH_NAMES[monday.getMonth()]}`;
    const sundayLabel = `${parseInt(pad(sunday.getDate()))} ${MONTH_NAMES[sunday.getMonth()]}`;
    return isThisWeek
        ? `Esta semana (${mondayLabel} – ${sundayLabel})`
        : `${mondayLabel} – ${sundayLabel} ${sunday.getFullYear()}`;
}

function renderUpcomingEvents() {
    changeListeners.forEach(cb => { try { cb(); } catch (e) { console.error(e); } });
    const container = document.getElementById('upcomingEventsList');
    if (!container) return;

    // Solo la semana actual (lunes a domingo)
    const today = getTodayStr();
    const { monday, sunday } = getWeekKey(today);
    const toStr = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
    const weekStart = toStr(monday);
    const weekEnd   = toStr(sunday);
    const horizon   = new Date(sunday);

    // Expandir los eventos de esta semana en ocurrencias concretas
    const expanded = [];
    calendarState.events.forEach(ev => {
        const n = normalizeEvent(ev);
        if (!n.recurrence) {
            if (n.date >= weekStart && n.date <= weekEnd) expanded.push({ ...n, _dateKey: n.date });
        } else {
            const cur = new Date(weekStart + 'T12:00:00');
            while (cur <= horizon) {
                const ds = `${cur.getFullYear()}-${pad(cur.getMonth()+1)}-${pad(cur.getDate())}`;
                if (eventOccursOnDate(n, ds)) expanded.push({ ...n, _dateKey: ds });
                cur.setDate(cur.getDate() + 1);
            }
        }
    });

    // Ordenar por fecha → hora
    expanded.sort((a, b) => {
        const dd = a._dateKey.localeCompare(b._dateKey);
        return dd !== 0 ? dd : timeToMinutes(a.startTime) - timeToMinutes(b.startTime);
    });

    // Deduplicar (mismo evento mismo día)
    const seen  = new Set();
    const dedup = expanded.filter(ev => {
        const k = `${ev.id}_${ev._dateKey}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });

    if (dedup.length === 0) {
        container.innerHTML = `<div class="empty-reports">${ic('inbox')} No hay eventos esta semana</div>`;
        return;
    }

    // Agrupar por semana
    const weeks = {}; // weekKey → { label, events[] }
    dedup.forEach(ev => {
        const { key, monday, sunday } = getWeekKey(ev._dateKey);
        if (!weeks[key]) {
            weeks[key] = {
                label:  getWeekLabel(monday, sunday, today),
                order:  key,
                events: []
            };
        }
        weeks[key].events.push(ev);
    });

    // Renderizar semana por semana
    container.innerHTML = '';
    Object.values(weeks)
        .sort((a, b) => a.order.localeCompare(b.order))
        .forEach(week => {
            // Encabezado de semana
            const weekHeader = document.createElement('div');
            weekHeader.className = 'upcoming-week-header';
            weekHeader.innerHTML = `${ic('calendar')}<span>${week.label}</span>`;
            container.appendChild(weekHeader);

            // Eventos de la semana
            week.events.forEach(ev => {
                const evType = eventTypes.find(t => t.key === ev.type);
                const dow    = new Date(ev._dateKey + 'T12:00:00').getDay();
                const item   = document.createElement('div');
                item.className = 'upcoming-event-item';
                item.innerHTML = `
                    <div class="upcoming-event-dot" style="background:${evType?.color||'#6B7280'}"></div>
                    <div class="upcoming-event-info">
                        <span class="upcoming-event-day">${DAY_NAMES_FULL[dow]} ${parseInt(ev._dateKey.split('-')[2])}</span>
                        <span class="upcoming-event-person">${ev.persons.join(', ')}</span>
                        <span class="upcoming-event-type">${withIcon(evType?.label||ev.type)}${ev.recurrence?` <span class="upcoming-recur-badge">${ic('repeat')}</span>`:''}</span>
                        <span class="upcoming-event-time">${ic('clock')} ${formatTimeRange(ev)}</span>
                        ${ev.note?`<span class="upcoming-event-note">"${ev.note}"</span>`:''}
                    </div>
                    <button class="btn-delete-event" title="Eliminar"
                        onclick="window.deleteCalendarEvent('${ev.id}',${!!ev.recurrence},'${ev._dateKey}')">${ic('x')}</button>
                `;
                container.appendChild(item);
            });
        });
}

// ===================================
// MODAL DEL DÍA
// ===================================
function openDayModal(dateStr) {
    const dayEvents = getEventsForDate(dateStr).sort((a,b) => {
        if (a.allDay && !b.allDay) return -1;
        if (!a.allDay && b.allDay) return  1;
        return timeToMinutes(a.startTime)-timeToMinutes(b.startTime);
    });

    const [y,m,d]   = dateStr.split('-');
    const dow        = new Date(dateStr+'T12:00:00').getDay();
    const dateLabel  = `${DAY_NAMES_FULL[dow]}, ${parseInt(d)} de ${MONTH_NAMES[parseInt(m)-1]} ${y}`;

    let modal = document.getElementById('dayModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'dayModal';
        modal.className = 'modal-overlay';
        document.body.appendChild(modal);
    }

    // ── Lista de eventos ─────────────────────────────────────
    const evListHTML = dayEvents.length === 0
        ? '<p class="no-events-msg">Sin eventos este día — agrega uno abajo.</p>'
        : dayEvents.map(ev => {
            const evType = eventTypes.find(t => t.key === ev.type);
            return `
                <div class="day-event-item" style="border-left:4px solid ${evType?.color||'#6B7280'}">
                    <div class="day-event-left">
                        <div class="day-event-time">${formatTimeRange(ev)}</div>
                        <div class="day-event-type">${withIcon(evType?.label||ev.type)}${ev.recurrence?` <span class="recur-tag">${ic('repeat')}</span>`:''}</div>
                        <div class="day-event-persons">${ev.persons.join(' · ')}</div>
                        ${ev.note?`<div class="day-event-note">${ev.note}</div>`:''}
                    </div>
                    <button class="btn-delete-event"
                        onclick="window.deleteCalendarEvent('${ev.id}',${!!ev.recurrence},'${dateStr}')">${ic('x')}</button>
                </div>`;
        }).join('');

    // ── Opciones de hora ─────────────────────────────────────
    let timeOptions = '<option value="">--:--</option>';
    for (let h = HOUR_START; h <= HOUR_END; h++) {
        ['00','30'].forEach(min => {
            if (h===HOUR_END && min==='30') return;
            timeOptions += `<option value="${pad(h)}:${min}">${pad(h)}:${min}</option>`;
        });
    }

    // ── Checkboxes de personas ───────────────────────────────
    const personsHTML = teamMembers.map(mb => `
        <label class="person-checkbox-label">
            <input type="checkbox" name="eventPerson" value="${mb}">
            <span>${mb.split(' ')[0]}</span>
        </label>`).join('');

    const typesHTML = eventTypes.map(t =>
        `<option value="${t.key}">${stripEmoji(t.label)}</option>`).join('');

    const recurDaysHTML = DAY_NAMES_SHORT.map((name,i) => `
        <label class="day-checkbox-label">
            <input type="checkbox" name="recurDay" value="${i}">
            <span>${name}</span>
        </label>`).join('');

    modal.innerHTML = `
        <div class="modal-content day-modal-content">

            <div class="day-modal-header">
                <h3>${ic('calendar')} ${dateLabel}</h3>
                <button class="modal-close-btn" id="closeDayModal">${ic('x')}</button>
            </div>

            <div class="day-modal-events">${evListHTML}</div>

            <div class="day-modal-form">
                <h4>${ic('plus')} Agregar Evento</h4>

                <div class="form-group">
                    <label class="form-label">${ic('tag')} Tipo</label>
                    <select id="eventType" class="modal-select">
                        <option value="">— Seleccionar —</option>
                        ${typesHTML}
                    </select>
                </div>

                <div class="form-group" id="personsGroup">
                    <label class="form-label">${ic('users')} <span id="personsLabel">Personas</span></label>
                    <div class="persons-checkbox-grid">
                        <label class="person-checkbox-label nobody-option" id="nobodyOption" hidden>
                            <input type="checkbox" id="eventNobody" checked>
                            <span>Nadie</span>
                        </label>
                        ${personsHTML}
                    </div>
                </div>

                <div class="form-group">
                    <label class="form-label">${ic('clock')} Horario</label>
                    <label class="allday-toggle">
                        <input type="checkbox" id="eventAllDay" checked>
                        <span>Todo el día</span>
                    </label>
                    <div id="timeFieldsWrapper" class="time-fields" style="display:none">
                        <div class="time-row">
                            <div class="time-col">
                                <label class="form-label-small">Desde</label>
                                <select id="eventStartTime" class="modal-select">${timeOptions}</select>
                            </div>
                            <div class="time-col">
                                <label class="form-label-small">Hasta</label>
                                <select id="eventEndTime" class="modal-select">${timeOptions}</select>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="form-group">
                    <label class="form-label">${ic('repeat')} Recurrencia</label>
                    <select id="eventRecurrence" class="modal-select">
                        <option value="none">Sin recurrencia</option>
                        <option value="daily">Todos los días</option>
                        <option value="weekly">Semanal (elige días)</option>
                    </select>
                    <div id="weeklyDaysWrapper" style="display:none" class="weekly-days-wrapper">
                        ${recurDaysHTML}
                    </div>
                    <div id="recurrenceEndWrapper" style="display:none" class="recurrence-end-wrapper">
                        <label class="form-label-small">Termina el (opcional)</label>
                        <input type="date" id="recurrenceEndDate" class="modal-input">
                    </div>
                </div>

                <div class="form-group">
                    <label class="form-label">${ic('note')} Nota (opcional)</label>
                    <input type="text" id="eventNote" class="modal-input"
                        placeholder="Ej: Inglés ...">
                </div>

                <button id="saveEventBtn" class="btn-confirm" style="width:100%;margin-top:4px">
                    Guardar Evento
                </button>
            </div>
        </div>
    `;

    modal.classList.add('active');

    // ── Listeners ────────────────────────────────────────────
    document.getElementById('closeDayModal').onclick = () => modal.classList.remove('active');
    modal.onclick = (e) => { if (e.target===modal) modal.classList.remove('active'); };

    // Holiday: las personas pasan a ser "¿Quién trabaja ese día?" con opción "Nadie"
    const typeSel      = document.getElementById('eventType');
    const personsLabel = document.getElementById('personsLabel');
    const nobodyOpt    = document.getElementById('nobodyOption');
    const nobodyChk    = document.getElementById('eventNobody');
    const personChks   = () => [...modal.querySelectorAll('input[name="eventPerson"]')];
    const syncHolidayMode = () => {
        const isHoliday = typeSel.value === 'holiday';
        personsLabel.textContent = isHoliday ? '¿Quién trabaja ese día?' : 'Personas';
        nobodyOpt.hidden = !isHoliday;
        if (isHoliday) nobodyChk.checked = !personChks().some(c => c.checked);
        modal.querySelector('.day-modal-form').classList.toggle('is-holiday', isHoliday);
    };
    typeSel.addEventListener('change', syncHolidayMode);
    nobodyChk.addEventListener('change', () => {
        if (nobodyChk.checked) personChks().forEach(c => { c.checked = false; });
    });
    personChks().forEach(c => c.addEventListener('change', () => {
        if (typeSel.value === 'holiday') nobodyChk.checked = !personChks().some(x => x.checked);
    }));

    // Todo el día toggle
    const allDayChk      = document.getElementById('eventAllDay');
    const timeFieldsWrap = document.getElementById('timeFieldsWrapper');
    allDayChk.addEventListener('change', () => {
        timeFieldsWrap.style.display = allDayChk.checked ? 'none' : 'block';
    });

    // Recurrencia toggle
    const recurSel    = document.getElementById('eventRecurrence');
    const wklyWrapper = document.getElementById('weeklyDaysWrapper');
    const recurEnd    = document.getElementById('recurrenceEndWrapper');
    recurSel.addEventListener('change', () => {
        wklyWrapper.style.display = recurSel.value==='weekly' ? 'flex' : 'none';
        recurEnd.style.display    = recurSel.value!=='none'   ? 'block' : 'none';
    });

    // Guardar
    document.getElementById('saveEventBtn').onclick = () => {
        const persons   = [...document.querySelectorAll('input[name="eventPerson"]:checked')].map(c=>c.value);
        const type      = document.getElementById('eventType').value;
        const allDay    = document.getElementById('eventAllDay').checked;
        const startTime = allDay ? '' : document.getElementById('eventStartTime').value;
        const endTime   = allDay ? '' : document.getElementById('eventEndTime').value;
        const note      = document.getElementById('eventNote').value.trim();
        const recType   = document.getElementById('eventRecurrence').value;
        const endDate   = document.getElementById('recurrenceEndDate')?.value || null;

        if (!type)               { alert('Selecciona el tipo de evento.');   return; }
        // En un holiday las personas marcadas son quienes trabajan (o "Nadie")
        if (persons.length===0 && type !== 'holiday') { alert('Selecciona al menos una persona.'); return; }
        if (!allDay && !startTime) { alert('Selecciona la hora de inicio.'); return; }

        let recurrence = null;
        if (recType==='daily') {
            recurrence = { type:'daily', days:[], endDate: endDate||null };
        } else if (recType==='weekly') {
            const days = [...document.querySelectorAll('input[name="recurDay"]:checked')].map(c=>parseInt(c.value));
            if (days.length===0) { alert('Elige al menos un día para la recurrencia semanal.'); return; }
            recurrence = { type:'weekly', days, endDate: endDate||null };
        }

        const newId = () => `evt_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;
        const newEvent = {
            id:        newId(),
            date:      dateStr,
            persons:   type === 'holiday' ? [] : persons,
            type,
            note,
            allDay:    type === 'holiday' ? true : allDay,
            startTime: type === 'holiday' ? '' : startTime,
            endTime:   type === 'holiday' ? '' : endTime,
            recurrence
        };
        calendarState.events.push(newEvent);

        // Holiday con gente trabajando: se guarda también su Working Holiday
        if (type === 'holiday' && persons.length) {
            calendarState.events.push({
                id: newId(), date: dateStr, persons, type: 'working_holiday',
                note: '', allDay: true, startTime: '', endTime: '', recurrence
            });
        }

        saveCalendarData();
        renderCalendar();
        renderUpcomingEvents();
        modal.classList.remove('active');
        console.log('✅ Evento guardado:', newEvent);
    };
}

// ===================================
// ELIMINAR EVENTO
// ===================================
window.deleteCalendarEvent = function(eventId, isRecurring, dateStr) {
    if (isRecurring) {
        showDeleteRecurrenceModal(eventId, dateStr);
    } else {
        if (!confirm('¿Eliminar este evento?')) return;
        calendarState.events = calendarState.events.filter(e=>e.id!==eventId);
        saveCalendarData();
        renderCalendar();
        renderUpcomingEvents();
        const m = document.getElementById('dayModal');
        if (m?.classList.contains('active') && dateStr) openDayModal(dateStr);
    }
};

function showDeleteRecurrenceModal(eventId, dateStr) {
    let modal = document.getElementById('deleteRecurModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'deleteRecurModal';
        modal.className = 'modal-overlay';
        document.body.appendChild(modal);
    }
    modal.innerHTML = `
        <div class="modal-content" style="text-align:center;padding:2rem">
            <div class="modal-hero-icon">${ic('repeat')}</div>
            <h3 style="color:var(--stryker-navy);margin-bottom:0.5rem">Evento Recurrente</h3>
            <p style="color:#555;margin-bottom:1.5rem">¿Qué deseas eliminar?</p>
            <div style="display:flex;flex-direction:column;gap:10px">
                <button class="btn-confirm" id="deleteAllRecur">Eliminar toda la serie</button>
                <button class="btn-cancel"  id="cancelDeleteRecur">Cancelar</button>
            </div>
        </div>`;
    modal.classList.add('active');

    document.getElementById('deleteAllRecur').onclick = () => {
        modal.classList.remove('active');
        calendarState.events = calendarState.events.filter(e=>e.id!==eventId);
        saveCalendarData();
        renderCalendar();
        renderUpcomingEvents();
        const dm = document.getElementById('dayModal');
        if (dm?.classList.contains('active') && dateStr) openDayModal(dateStr);
    };
    document.getElementById('cancelDeleteRecur').onclick = () => modal.classList.remove('active');
    modal.onclick = (e) => { if (e.target===modal) modal.classList.remove('active'); };
}

// ===================================
// NAVEGACIÓN DE MESES
// ===================================
function setupCalendarNavigation() {
    document.getElementById('calPrevMonth')?.addEventListener('click', () => {
        calendarState.currentMonth--;
        if (calendarState.currentMonth < 0) { calendarState.currentMonth=11; calendarState.currentYear--; }
        renderCalendar();
    });
    document.getElementById('calNextMonth')?.addEventListener('click', () => {
        calendarState.currentMonth++;
        if (calendarState.currentMonth > 11) { calendarState.currentMonth=0; calendarState.currentYear++; }
        renderCalendar();
    });
}

console.log('📅 Módulo CALENDARIO cargado correctamente');