// ===== Helpers =====

function cell(index) {
    return document.getElementById('c' + (index + 1));
}

function setCell(index, mark) {
    cell(index).textContent = mark;
}

function setLabel(id, text) {
    document.getElementById(id).textContent = text;
}

function addChatLine(text) {
    const chatLog = document.getElementById('chat-log');
    chatLog.value += text + '\n';
    chatLog.scrollTop = chatLog.scrollHeight;
}

// Every cell click is passed (by index) to all registered handlers
const cellClickHandlers = [];
for (let i = 0; i < 9; i++) {
    cell(i).onclick = () => {
        for (const handler of [...cellClickHandlers]) {
            handler(i);
        }
    };
}

// Registers a click handler; returns a function that removes it
function onCellClick(handler) {
    cellClickHandlers.push(handler);
    return () => {
        const pos = cellClickHandlers.indexOf(handler);
        if (pos !== -1) cellClickHandlers.splice(pos, 1);
    };
}

// ===== Connection between tabs =====

class Connection {
    constructor(room) {
        this.id = Math.random().toString(36).slice(2, 6);
        this.channel = new BroadcastChannel('tictactoe-' + room);
        this.handlers = [];

        // Runs for every message sent by ANOTHER tab (never by this one)
        this.channel.onmessage = (event) => {
            const msg = event.data;
            console.log('received', msg);
            for (const handler of [...this.handlers]) {
                handler(msg);
            }
        };
    }

    // Adds "from" (this tab's id) to every message
    send(msg) {
        const fullMsg = { ...msg, from: this.id };
        console.log('sent', fullMsg);
        this.channel.postMessage(fullMsg);
    }

    // Registers a message handler; returns a function that removes it
    onMessage(handler) {
        this.handlers.push(handler);
        return () => {
            this.handlers = this.handlers.filter(h => h !== handler);
        };
    }
}

// ===== Connect button + chat =====

let conn = null;

document.getElementById('connect-btn').onclick = () => {
    const room = document.getElementById('room-txt').value || 'room-1';
    conn = new Connection(room);
    setLabel('tab-lbl', 'Connected as tab ' + conn.id);

    document.getElementById('connect-btn').disabled = true;
    document.getElementById('room-txt').disabled = true;
    document.getElementById('host-btn').disabled = false;
    document.getElementById('join-btn').disabled = false;
    document.getElementById('chat-txt').disabled = false;
    document.getElementById('chat-btn').disabled = false;

    conn.onMessage((msg) => {
        if (msg.type === 'chat') {
            addChatLine(msg.from + ': ' + msg.text);
        }
    });
};

document.getElementById('chat-btn').onclick = () => {
    const input = document.getElementById('chat-txt');
    if (input.value === '') return;
    conn.send({ type: 'chat', text: input.value });
    addChatLine('me: ' + input.value);
    input.value = '';
};

document.getElementById('host-btn').onclick = () => {
    document.getElementById('host-btn').disabled = true;
    document.getElementById('join-btn').disabled = true;
    startAsHost();
};

document.getElementById('join-btn').onclick = () => {
    document.getElementById('host-btn').disabled = true;
    document.getElementById('join-btn').disabled = true;
    startAsGuest();
};

// ===== Game =====

const TURN_TIME_MS = 60 * 1000;
let opponentId = null;

const WINNING_LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],   // rows
    [0, 3, 6], [1, 4, 7], [2, 5, 8],   // columns
    [0, 4, 8], [2, 4, 6]               // diagonals
];

// Returns 'X' or 'O' for a win, 'draw' for a full board, otherwise null
function checkWinner(board) {
    for (const [a, b, c] of WINNING_LINES) {
        if (board[a] !== null && board[a] === board[b] && board[a] === board[c]) {
            return board[a];
        }
    }
    return board.every(mark => mark !== null) ? 'draw' : null;
}

// Resolves with the index of the next click on an empty cell,
// or null if timeoutMs passes first
function waitForClick(board, timeoutMs) {
    return new Promise((resolve) => {
        let timer = null;

        const stop = onCellClick((index) => {
            if (board[index] !== null) return;   // taken cell: keep waiting
            stop();
            clearTimeout(timer);
            resolve(index);
        });

        if (timeoutMs !== undefined) {
            timer = setTimeout(() => {
                stop();
                resolve(null);
            }, timeoutMs);
        }
    });
}

// Resolves with the next message whose type is in `types`,
// or null if timeoutMs passes first
function waitForMessage(types, timeoutMs) {
    return new Promise((resolve) => {
        let timer = null;

        const stop = conn.onMessage((msg) => {
            if (!types.includes(msg.type)) return;
            stop();
            clearTimeout(timer);
            resolve(msg);
        });

        if (timeoutMs !== undefined) {
            timer = setTimeout(() => {
                stop();
                resolve(null);
            }, timeoutMs);
        }
    });
}

async function startAsHost() {
    setLabel('game-over-lbl', 'Waiting for someone to join...');

    const hello = await waitForMessage(['hello']);
    opponentId = hello.from;
    conn.send({ type: 'welcome', to: opponentId });

    setLabel('game-over-lbl', '');
    await playGame('X');
}

async function startAsGuest() {
    setLabel('game-over-lbl', 'Looking for a host...');

    // BroadcastChannel doesn't store messages, so keep repeating hello
    // until a welcome addressed to this tab arrives
    while (true) {
        conn.send({ type: 'hello' });
        const welcome = await waitForMessage(['welcome'], 1000);

        if (welcome !== null && welcome.to === conn.id) {
            opponentId = welcome.from;
            break;
        }
    }

    setLabel('game-over-lbl', '');
    await playGame('O');
}

// myMark is 'X' (host, moves first) or 'O' (guest)
async function playGame(myMark) {
    const board = Array(9).fill(null);
    let turn = 'X';
    let moveNumber = 0;
    let winner = checkWinner(board);

    setLabel('me-lbl', myMark);

    while (winner === null) {
        setLabel('next-lbl', turn);
        const stopCountdown = startCountdown(TURN_TIME_MS);

        if (turn === myMark) {
            const index = await waitForClick(board, TURN_TIME_MS);
            stopCountdown();

            if (index === null) {
                conn.send({ type: 'forfeit' });
                setLabel('game-over-lbl', 'You ran out of time. You lose.');
                return;
            }

            board[index] = myMark;
            setCell(index, myMark);
            conn.send({ type: 'move', index, n: moveNumber });
        } else {
            // Extra second gives the opponent's message time to arrive
            const msg = await waitForMessage(['move', 'forfeit'], TURN_TIME_MS + 1000);
            stopCountdown();

            if (msg === null || msg.type === 'forfeit') {
                setLabel('game-over-lbl', 'No move from your opponent in time. You win!');
                return;
            }

            board[msg.index] = turn;
            setCell(msg.index, turn);
        }

        moveNumber++;
        turn = (turn === 'X') ? 'O' : 'X';
        winner = checkWinner(board);
    }

    if (winner === 'draw') {
        setLabel('game-over-lbl', "It's a draw!");
    } else if (winner === myMark) {
        setLabel('game-over-lbl', 'You win!');
    } else {
        setLabel('game-over-lbl', 'You lose.');
    }
}

// Shows the seconds left in 'timer-lbl'; returns a function that stops it
function startCountdown(ms) {
    const endTime = Date.now() + ms;
    const show = () => {
        const secondsLeft = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
        setLabel('timer-lbl', secondsLeft);
    };
    show();
    const interval = setInterval(show, 250);
    return () => {
        clearInterval(interval);
        setLabel('timer-lbl', '');
    };
}
