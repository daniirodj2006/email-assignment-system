import './icons.js';
import { ic, stripEmoji } from './icons.js';
import { saveToFirebase, listenToFirebase, loadFromFirebase } from './firebase-config.js';
import { initInfoSection } from './info.js';
import { initCalendarioSection, getPersonEventsToday, eventTypes, preloadCalendar } from './calendario.js';
import { initTasks } from './tasks.js';
import { initImportanteSection } from './importante.js';
import { initLinksSection } from './links.js';
initLinksSection();

// ===================================
// CONFIGURACIÓN DEL EQUIPO
// ===================================
const teamMembers = [
    'Moni', 'Ale', 'Steph', 'Diana', 'Dani', 'Sofi', 'Ali'
];

// Mapa de nombre corto → nombre completo (para cruzar con el calendario)
const nameMap = {
    'Moni':  'Mónica Murillo',
    'Ale':   'Alejandra Murillo',
    'Steph': 'Stephanie Gutierrez',
    'Dani':  'Daniela Rodriguez',
    'Sofi':  'Sofia Calderon',
    'Ali':   'Alisson Elizondo',
    'Diana': 'Diana Calderon'
};

const weekDays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];

// Eventos del calendario que NO sacan a la persona de los turnos
const NON_BLOCKING_EVENTS = ['cumpleanos', 'working_holiday', 'holiday', 'custom_statement', 'termination', 'out_of_us'];

// La rotación semanal usa 6 posiciones: 5 días + 1 día libre.
// La clave en Firebase sigue siendo 'Día Libre' para no perder lo guardado; en pantalla dice "Semana libre"
const DAY_OFF = 'Día Libre';
const DAY_OFF_LABEL = 'Semana libre';
const rotationSlots = [...weekDays, DAY_OFF];

// Personas que entran en la rotación semanal (Ali solo trabaja lunes, no rota)
const rotationMembers = ['Moni', 'Ale', 'Steph', 'Diana', 'Dani', 'Sofi'];

// ===================================
// ESTADO DE LA APLICACIÓN
// ===================================
let appState = {
    weekAssignments: {},
    queue:           [...teamMembers],
    currentIndex:    0,
    teamStatus:      {},
    // Personas que tienen evento hoy pero se confirmaron para estar en el queue
    queueOverrides:  { date: '', members: [] }
};

let isUpdatingFromFirebase = false;

// ===================================
// INICIALIZACIÓN
// ===================================
document.addEventListener('DOMContentLoaded', () => {
    loadFromFirebase((data) => {
        if (data) {
            appState = {
                weekAssignments: data.weekAssignments || {},
                queue:           data.queue           || [...teamMembers],
                currentIndex:    data.currentIndex    || 0,
                teamStatus:      data.teamStatus      || {},
                queueOverrides:  data.queueOverrides  || { date: '', members: [] }
            };
        }

        initializeTeamStatus();
        if (ensureWeekAssignments()) saveState();
        updateQueue();
        renderWeekGrid();
        renderQueue();
        renderTeamStatus();
        setupEventListeners();

        // Cargar el calendario desde el inicio: estado del equipo, cumpleaños y holiday de hoy
        preloadCalendar((todayEvents) => {
            updateQueue();
            renderTeamStatus();
            renderTodayBanner(todayEvents);
            initTasks();   // carga las tareas para el tab Tasks
        });

        // Escuchar cambios en tiempo real
        listenToFirebase((newData) => {
            if (!isUpdatingFromFirebase) {
                isUpdatingFromFirebase = true;

                appState = {
                    weekAssignments: newData.weekAssignments || {},
                    queue:           newData.queue           || [...teamMembers],
                    currentIndex:    newData.currentIndex    || 0,
                    teamStatus:      newData.teamStatus      || {},
                    queueOverrides:  newData.queueOverrides  || { date: '', members: [] }
                };

                renderWeekGrid();
                renderQueue();
                renderTeamStatus();

                setTimeout(() => { isUpdatingFromFirebase = false; }, 100);
            }
        });
    });

    initTabs();
    initThemeToggle();
});

// ===================================
// RANGO DE LA SEMANA ("Semana del 14 al 18 de diciembre")
// ===================================
function renderWeekRange() {
    const el = document.getElementById('weekRange');
    if (!el) return;
    const MONTHS = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const d = new Date();
    const dow = d.getDay();
    // Fin de semana: se muestra la semana laboral que viene
    const monday = new Date(d);
    monday.setDate(d.getDate() + (dow === 0 ? 1 : dow === 6 ? 2 : 1 - dow));
    const friday = new Date(monday);
    friday.setDate(monday.getDate() + 4);
    const sameMonth = monday.getMonth() === friday.getMonth();
    el.textContent = sameMonth
        ? `Semana del ${monday.getDate()} al ${friday.getDate()} de ${MONTHS[friday.getMonth()]}`
        : `Semana del ${monday.getDate()} de ${MONTHS[monday.getMonth()]} al ${friday.getDate()} de ${MONTHS[friday.getMonth()]}`;
}

// ===================================
// AVISO DE HOY: CUMPLEAÑOS / HOLIDAY
// ===================================
function shortName(fullName) {
    return Object.keys(nameMap).find(k => nameMap[k] === fullName) || fullName.split(' ')[0];
}

function renderTodayBanner(todayEvents = []) {
    const el = document.getElementById('todayBanner');
    if (!el) return;
    el.innerHTML = '';

    const birthdayNames = [...new Set(todayEvents
        .filter(ev => ev.type === 'cumpleanos')
        .flatMap(ev => ev.persons).map(shortName))];
    const holiday = todayEvents.find(ev => ev.type === 'holiday');
    const workingNames = [...new Set(todayEvents
        .filter(ev => ev.type === 'working_holiday')
        .flatMap(ev => ev.persons).map(shortName))];

    if (birthdayNames.length) {
        const b = document.createElement('div');
        b.className = 'today-banner banner-birthday';
        b.innerHTML = `
            <span class="banner-icon">${ic('cake')}</span>
            <div class="banner-text">
                <strong>¡Hoy cumple ${birthdayNames.join(' y ')}!</strong>
                <span>No olvides felicitar${birthdayNames.length > 1 ? 'las' : 'la'}.</span>
            </div>`;
        el.appendChild(b);
    }

    if (holiday) {
        const h = document.createElement('div');
        h.className = 'today-banner banner-holiday';
        h.innerHTML = `
            <div class="banner-text">
                <strong>Hoy es Holiday${holiday.note ? ` · ${holiday.note}` : ''}</strong>
                <span>${workingNames.length
                    ? `Working holiday: ${workingNames.join(', ')}`
                    : 'Nadie asignado como working holiday todavía.'}</span>
            </div>`;
        el.appendChild(h);
    }
}

// ===================================
// MODO CLARO / OSCURO
// ===================================
function initThemeToggle() {
    const toggle = document.getElementById('themeToggle');
    if (!toggle) return;

    // aria-pressed="true" = modo claro (así funciona el toggle de la luna)
    const sync = () => {
        const light = document.documentElement.getAttribute('data-theme') !== 'dark';
        toggle.setAttribute('aria-pressed', String(light));
    };

    toggle.addEventListener('click', () => {
        const light = toggle.matches('[aria-pressed="false"]');
        const theme = light ? 'light' : 'dark';
        toggle.setAttribute('aria-pressed', String(light));
        document.documentElement.setAttribute('data-theme', theme);
        try { localStorage.setItem('theme', theme); } catch (e) { /* sin almacenamiento */ }
    });

    sync();
}

// ===================================
// GUARDAR EN FIREBASE
// ===================================
function saveState() {
    if (!isUpdatingFromFirebase) {
        saveToFirebase(appState);
    }
}

// ===================================
// INICIALIZAR ESTADO DEL EQUIPO
// ===================================
function initializeTeamStatus() {
    // Agrega a cualquier persona nueva (ej. Diana) sin borrar los estados existentes
    teamMembers.forEach(member => {
        if (!appState.teamStatus[member]) appState.teamStatus[member] = 'presente';
    });
}

// ===================================
// OBTENER PERSONAS DISPONIBLES
// ===================================
// ===================================
// EXCEPCIONES DEL DÍA (evento en calendario pero confirmada en el queue)
// ===================================
function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function getOverrides() {
    const o = appState.queueOverrides || {};
    // Las excepciones solo valen para el día en que se hicieron
    return o.date === todayKey() ? (o.members || []) : [];
}
function isOverridden(member) {
    return getOverrides().includes(member);
}
function setOverride(member, on) {
    const list = new Set(getOverrides());
    on ? list.add(member) : list.delete(member);
    appState.queueOverrides = { date: todayKey(), members: [...list] };
}
/** Eventos de hoy que sacan a la persona del queue */
function getBlockingEvents(member) {
    return getPersonEventsToday(nameMap[member]).filter(ev => !NON_BLOCKING_EVENTS.includes(ev.type));
}

function getAvailableMembers() {
    const today      = new Date();
    const dayOfWeek  = today.getDay();

    // Solo personas con estado "presente"
    let available = teamMembers.filter(member =>
        appState.teamStatus[member] === 'presente'
    );

    // Excluir personas con eventos en el calendario HOY
    // (cumpleaños y working holiday no sacan a nadie de los turnos)
    available = available.filter(member => {
        if (isOverridden(member)) return true;   // confirmada manualmente
        const calendarEvents = getBlockingEvents(member);
        if (calendarEvents.length > 0) {
            console.log(`📅 ${member} excluido/a por evento en calendario: ${calendarEvents[0].type}`);
            return false;
        }
        return true;
    });

    // Ali solo trabaja los lunes
    if (dayOfWeek !== 1) {
        available = available.filter(member => member !== 'Ali');
        console.log('📅 Hoy no es Lunes — Ali excluida del sistema de turnos');
    } else {
        console.log('📅 Hoy es Lunes — Ali incluida en el sistema de turnos');
    }

    return available;
}

// ===================================
// ASIGNACIÓN SEMANAL CON ROTACIÓN
// ===================================

/** Si falta alguna posición (primera vez o persona nueva), la completa sin romper lo que ya hay */
function ensureWeekAssignments() {
    const current = appState.weekAssignments || {};
    const used = new Set();
    let changed = false;

    // Limpia nombres que ya no rotan (ej. Ali) o repetidos de semanas anteriores
    rotationSlots.forEach(slot => {
        const m = current[slot];
        if (m && (!rotationMembers.includes(m) || used.has(m))) { current[slot] = ''; changed = true; }
        else if (m) used.add(m);
    });
    const pending = rotationMembers.filter(m => !used.has(m));

    rotationSlots.forEach(slot => {
        if (!current[slot] && pending.length) {
            current[slot] = pending.shift();
            changed = true;
        }
    });

    appState.weekAssignments = current;
    return changed;
}

/** Rota a la derecha: cada persona pasa a la siguiente posición; la del día libre vuelve al lunes */
function rotateWeek(direction = 1) {
    ensureWeekAssignments();
    const order = rotationSlots.map(slot => appState.weekAssignments[slot] || '');
    const n = order.length;
    const rotated = order.map((_, i) => order[(i - direction + n) % n]);

    rotationSlots.forEach((slot, i) => { appState.weekAssignments[slot] = rotated[i]; });

    saveState();
    renderWeekGrid();
    console.log(direction > 0 ? '🔁 Semana rotada →' : '↩️ Rotación deshecha ←', appState.weekAssignments);
}

/** Asigna al azar las 6 posiciones (5 días + día libre) */
function shuffleWeek() {
    const members = [...rotationMembers];
    for (let i = members.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [members[i], members[j]] = [members[j], members[i]];
    }
    rotationSlots.forEach((slot, i) => { appState.weekAssignments[slot] = members[i]; });
    saveState();
    renderWeekGrid();
    console.log('🔀 Semana aleatoria:', appState.weekAssignments);
}

// ===================================
// RENDERIZAR ASIGNACIÓN (filas por día)
// ===================================
function renderWeekGrid() {
    const weekGrid = document.getElementById('weekGrid');
    if (!weekGrid) return;

    weekGrid.innerHTML = '';
    const todayName = ['Domingo', ...weekDays, 'Sábado'][new Date().getDay()];
    renderWeekRange();

    rotationSlots.forEach(slot => {
        const isOff   = slot === DAY_OFF;
        const isToday = slot === todayName;

        const row = document.createElement('div');
        row.className = 'assign-row' + (isOff ? ' is-off' : '') + (isToday ? ' is-today' : '');

        const label = document.createElement('div');
        label.className = 'assign-day';
        label.innerHTML = `<span class="assign-day-name">${isOff ? DAY_OFF_LABEL : slot}</span>`;

        const select = document.createElement('select');
        select.className = 'assign-select';
        select.id = `select-${slot.replace(/\s+/g, '-')}`;
        select.setAttribute('aria-label', `Persona para ${slot}`);

        const emptyOption = document.createElement('option');
        emptyOption.value = '';
        emptyOption.textContent = '— Seleccionar —';
        select.appendChild(emptyOption);

        rotationMembers.forEach(member => {
            const option = document.createElement('option');
            option.value = member;
            option.textContent = member;
            if (appState.weekAssignments[slot] === member) option.selected = true;
            select.appendChild(option);
        });

        select.addEventListener('change', (e) => {
            appState.weekAssignments[slot] = e.target.value;
            saveState();
            console.log(`${slot} asignado a: ${e.target.value}`);
        });

        row.appendChild(label);
        row.appendChild(select);
        weekGrid.appendChild(row);
    });
}

// ===================================
// ACTUALIZAR COLA DE TURNOS
// ===================================
function updateQueue() {
    const available = getAvailableMembers();

    if (available.length === 0) {
        appState.queue        = [];
        appState.currentIndex = 0;
        renderQueue();
        return;
    }

    appState.queue = [...available];

    if (appState.currentIndex >= appState.queue.length) {
        appState.currentIndex = 0;
    }

    const currentPerson = appState.queue[appState.currentIndex];
    if (!currentPerson || appState.teamStatus[currentPerson] !== 'presente') {
        appState.currentIndex = 0;
    }

    saveState();
    renderQueue();
}

// ===================================
// AVANZAR AL SIGUIENTE TURNO
// ===================================
function nextTurn() {
    const available = getAvailableMembers();

    if (available.length === 0) {
        alert('No hay personas disponibles en la cola.');
        return;
    }

    appState.currentIndex = (appState.currentIndex + 1) % appState.queue.length;
    saveState();
    renderQueue();

    console.log('➡️ Avanzó al siguiente turno');
}

// ===================================
// REGRESAR AL TURNO ANTERIOR
// ===================================
function prevTurn() {
    const available = getAvailableMembers();

    if (available.length === 0) {
        alert('No hay personas disponibles en la cola.');
        return;
    }

    const n = appState.queue.length;
    appState.currentIndex = (appState.currentIndex - 1 + n) % n;
    saveState();
    renderQueue();

    console.log('⬅️ Regresó al turno anterior');
}

// ===================================
// RENDERIZAR SISTEMA DE TURNOS
// ===================================
function renderQueue() {
    const available = getAvailableMembers();

    const currentPersonEl = document.getElementById('currentPerson');
    if (currentPersonEl) {
        currentPersonEl.textContent = available.length === 0
            ? 'Sin personas disponibles'
            : (appState.queue[appState.currentIndex] || '-');
    }

    const prevPersonEl = document.getElementById('prevPerson');
    if (prevPersonEl) {
        const n = appState.queue.length;
        prevPersonEl.textContent = (available.length === 0 || n < 2)
            ? '-'
            : (appState.queue[(appState.currentIndex - 1 + n) % n] || '-');
    }

    const nextPersonEl = document.getElementById('nextPerson');
    if (nextPersonEl) {
        if (available.length === 0) {
            nextPersonEl.textContent = '-';
        } else {
            const nextIndex = (appState.currentIndex + 1) % appState.queue.length;
            nextPersonEl.textContent = appState.queue[nextIndex] || '-';
        }
    }

    const queueListEl = document.getElementById('queueList');
    if (queueListEl) {
        queueListEl.innerHTML = '';
        appState.queue.forEach((member, index) => {
            const li = document.createElement('li');
            li.textContent = member;
            if (index === appState.currentIndex) li.classList.add('is-current');
            queueListEl.appendChild(li);
        });
    }
}

// ===================================
// RENDERIZAR ESTADO DEL EQUIPO
// ===================================
function renderTeamStatus() {
    const teamStatusEl = document.getElementById('teamStatus');
    if (!teamStatusEl) return;

    teamStatusEl.innerHTML = '';

    const statuses = [
        { key: 'presente', label: 'Presente' },
        { key: 'lunch',    label: 'Lunch'    },
        { key: 'meeting',  label: 'Meeting'  },
        { key: 'ausente',  label: 'Ausente'  }
    ];

    teamMembers.forEach(member => {
        const calEvents     = getBlockingEvents(member);
        const isBirthday    = getPersonEventsToday(nameMap[member]).some(ev => ev.type === 'cumpleanos');
        const hasCalEvent   = calEvents.length > 0;
        const calEventLabel = hasCalEvent
            ? stripEmoji(eventTypes.find(t => t.key === calEvents[0].type)?.label || calEvents[0].type).trim()
            : null;
        const overridden    = hasCalEvent && isOverridden(member);
        // Si tiene evento y no se confirmó, se muestra como "Fuera" aunque su estado guardado sea Presente
        const isOut         = hasCalEvent && !overridden;
        const current       = isOut ? 'fuera' : (appState.teamStatus[member] || 'presente');

        const row = document.createElement('div');
        row.className = `assign-row status-row status-${current}`;

        const label = document.createElement('div');
        label.className = 'assign-day';
        // El motivo ya se ve en el menú ("Fuera · Curso"), así que solo va el nombre
        // Bloqueada (no está en el queue): fuera por calendario, lunch, meeting o ausente
        const isLocked = isOut || ['lunch', 'meeting', 'ausente'].includes(current);
        if (isLocked) row.classList.add('is-locked');
        label.innerHTML = (isLocked ? `<span class="lock-ic" title="No está en el queue">${ic('lock')}</span>` : '') +
            `<span class="assign-day-name">${member}</span>`;
        if (isOut) row.title = `${member} está fuera por: ${calEventLabel}. Puedes cambiarla si hace falta.`;

        const select = document.createElement('select');
        select.className = 'assign-select';
        select.setAttribute('aria-label', `Estado de ${member}`);

        const options = hasCalEvent
            ? [{ key: 'fuera', label: `Fuera · ${calEventLabel}` }, ...statuses]
            : statuses;

        options.forEach(st => {
            const option = document.createElement('option');
            option.value = st.key;
            option.textContent = st.label;
            if (current === st.key) option.selected = true;
            select.appendChild(option);
        });

        select.addEventListener('change', (e) => {
            const newStatus = e.target.value;

            // Volver a "Fuera": quitar la excepción del día
            if (newStatus === 'fuera') {
                setOverride(member, false);
                applyStatusChange(member, appState.teamStatus[member] || 'presente');
                return;
            }

            // Tiene evento y no estaba confirmada: pedir validación antes de meterla al queue
            if (newStatus === 'presente' && isOut) {
                showCalendarConflictModal(member, calEventLabel,
                    () => { setOverride(member, true); applyStatusChange(member, 'presente'); },
                    () => { select.value = current; }
                );
                return;
            }

            // Cualquier otro estado con evento activo cuenta como confirmación del día
            if (isOut) setOverride(member, true);
            applyStatusChange(member, newStatus);
        });

        row.appendChild(label);
        row.appendChild(select);
        teamStatusEl.appendChild(row);
    });
}

// ===================================
// CAMBIAR ESTADO DE UNA PERSONA
// ===================================
function changePersonStatus(member, newStatus, hasCalEvent, calEventLabel) {
    // Si alguien con evento en calendario se quiere marcar como "presente"
    // → mostrar popup de confirmación
    if (newStatus === 'presente' && hasCalEvent) {
        showCalendarConflictModal(member, calEventLabel,
            () => {
                // Confirmado: agregar al queue igual
                applyStatusChange(member, newStatus);
            },
            () => {
                // Cancelado: no hacer nada
                console.log(`❌ Adición de ${member} al queue cancelada`);
            }
        );
        return;
    }

    applyStatusChange(member, newStatus);
}

function applyStatusChange(member, newStatus) {
    appState.teamStatus[member] = newStatus;
    updateQueue();
    saveState();
    renderTeamStatus();
    renderQueue();
    console.log(`${member} cambió a: ${newStatus}`);
}

// ===================================
// POPUP: CONFIRMAR AGREGAR AL QUEUE
// (cuando la persona tiene evento en el calendario)
// ===================================
function showCalendarConflictModal(member, calEventLabel, onConfirm, onCancel) {
    let modal = document.getElementById('calConflictModal');

    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'calConflictModal';
        modal.className = 'modal-overlay';
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content cal-conflict-modal">
            <div class="cal-conflict-icon">${ic('calendar')}</div>
            <h3>${member} está fuera</h3>
            <p class="cal-conflict-reason">
                Motivo: <strong>${stripEmoji(calEventLabel)}</strong>
            </p>
            <p class="cal-conflict-question">
                ¿Seguro que quieres agregarlo/a a la cola de turnos de todos modos?
            </p>
            <div class="modal-buttons">
                <button class="btn-confirm" id="calConflictConfirm">Sí, agregar al queue</button>
                <button class="btn-cancel"  id="calConflictCancel">Cancelar</button>
            </div>
        </div>
    `;

    modal.classList.add('active');

    const close = () => modal.classList.remove('active');

    document.getElementById('calConflictConfirm').onclick = () => {
        close();
        if (onConfirm) onConfirm();
    };

    document.getElementById('calConflictCancel').onclick = () => {
        close();
        if (onCancel) onCancel();
    };

    modal.onclick = (e) => {
        if (e.target === modal) {
            close();
            if (onCancel) onCancel();
        }
    };
}

// ===================================
// EVENT LISTENERS
// ===================================
function setupEventListeners() {
    const rotateBtn = document.getElementById('rotateWeek');
    if (rotateBtn) rotateBtn.addEventListener('click', () => rotateWeek(1));

    const rotateBackBtn = document.getElementById('rotateBack');
    if (rotateBackBtn) rotateBackBtn.addEventListener('click', () => rotateWeek(-1));

    const shuffleBtn = document.getElementById('shuffleWeek');
    if (shuffleBtn) shuffleBtn.addEventListener('click', shuffleWeek);

    const nextBtn = document.getElementById('nextBtn');
    if (nextBtn) {
        nextBtn.addEventListener('click', nextTurn);
    }

    const prevBtn = document.getElementById('prevBtn');
    if (prevBtn) {
        prevBtn.addEventListener('click', prevTurn);
    }
}

// ===================================
// SISTEMA DE NAVEGACIÓN POR PESTAÑAS
// ===================================
function initTabs() {
    const tabs  = document.querySelectorAll('.tab-item');
    const pages = document.querySelectorAll('.page-content');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const targetPage = tab.dataset.tab;

            tabs.forEach(t  => t.classList.remove('active'));
            pages.forEach(p => p.classList.remove('active'));

            tab.classList.add('active');
            document.getElementById(`page-${targetPage}`).classList.add('active');

            console.log(`📄 Navegando a: ${targetPage}`);

            if (targetPage === 'info')        initInfoSection();
            if (targetPage === 'reportes')    initCalendarioSection();
            if (targetPage === 'importante')  initImportanteSection();
            if (targetPage === 'tasks')       initTasks();
        });
    });

    console.log('✅ Sistema de pestañas inicializado');
}