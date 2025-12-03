import * as THREE from 'three';

// --- Constants ---
const CHUNK_SIZE = 400; // Size of each terrain chunk
const RENDER_DISTANCE = 2; // How many chunks to render in each direction
const WORLD_SIZE = CHUNK_SIZE * (RENDER_DISTANCE * 2 + 1); // For compatibility
const GRAVITY = 0.1;
const FLAP_FORCE = 0.4;
const FORWARD_SPEED_BOOST = 0.6;
const MAX_SPEED = 0.6;
const DRAG = 0.98;
const TURN_SPEED = 0.05;
const STAR_COUNT = 150; // Reduced for better performance

let score = 0;
let currentLevel = 1;
let starsCollected = 0;
let starsDelivered = false; // Track if stars have been delivered to nest
let isGameOver = false;
let stars = [];
let eagles = [];
let houses = []; // Track houses for collision
let cars = []; // Track cars for collision and movement
let trees = []; // Track trees for spacing
let bushes = []; // Track bushes for spacing
let windmills = []; // Track windmills for collision
let planes = []; // Track planes for collision
let planeSounds = new Map(); // Map of plane mesh -> {oscillators, gainNodes}
let windmillSounds = new Map(); // Map of windmill mesh -> {oscillators, gainNodes}
let clouds = []; // Track clouds for repositioning
let nests = []; // Track nests on houses
let homeNest = null; // Starting nest position
let birdWings = { left: null, right: null };
let wingFlapTime = 0;
let levelCompleteAnimation = false;
let levelCompleteTime = 0;
let completedNestPosition = null; // Store nest position for level complete animation

// --- Audio Setup ---
let audioContext = null;

function initAudio() {
    if (!audioContext) {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        
        // Create sounds for existing planes if they were created before audio was initialized
        planes.forEach(plane => {
            if (!planeSounds.has(plane.mesh)) {
                const soundData = createPlaneSound(plane);
                if (soundData) {
                    planeSounds.set(plane.mesh, soundData);
                }
            }
        });
        
        // Create sounds for existing windmills if they were created before audio was initialized
        windmills.forEach(windmill => {
            if (!windmillSounds.has(windmill.mesh)) {
                const soundData = createWindmillSound(windmill);
                if (soundData) {
                    windmillSounds.set(windmill.mesh, soundData);
                }
            }
        });
    }
    if (audioContext.state === 'suspended') {
        audioContext.resume();
    }
}

function playStarSound() {
    if (!audioContext) return;
    
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    
    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, audioContext.currentTime); // A5
    oscillator.frequency.setValueAtTime(1100, audioContext.currentTime + 0.05); // C#6
    oscillator.frequency.setValueAtTime(1320, audioContext.currentTime + 0.1); // E6
    
    gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2);
    
    oscillator.start(audioContext.currentTime);
    oscillator.stop(audioContext.currentTime + 0.25);
}

function playLevelCompleteSound() {
    if (!audioContext) return;
    
    const notes = [523, 659, 784, 1047]; // C5, E5, G5, C6
    
    notes.forEach((freq, i) => {
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(freq, audioContext.currentTime + i * 0.15);
        
        gainNode.gain.setValueAtTime(0, audioContext.currentTime + i * 0.15);
        gainNode.gain.linearRampToValueAtTime(0.4, audioContext.currentTime + i * 0.15 + 0.05);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + i * 0.15 + 0.4);
        
        oscillator.start(audioContext.currentTime + i * 0.15);
        oscillator.stop(audioContext.currentTime + i * 0.15 + 0.5);
    });
}

function createPlaneSound(plane) {
    if (!audioContext) return null;
    
    // Create multiple oscillators for a richer engine sound
    const oscillators = [];
    const gainNodes = [];
    const masterGain = audioContext.createGain();
    masterGain.connect(audioContext.destination);
    masterGain.gain.setValueAtTime(0, audioContext.currentTime);
    
    // Base engine frequencies (low rumble)
    const baseFreqs = [80, 120, 160]; // Multiple harmonics for engine sound
    
    baseFreqs.forEach((freq, i) => {
        const osc = audioContext.createOscillator();
        const gain = audioContext.createGain();
        
        osc.connect(gain);
        gain.connect(masterGain);
        
        osc.type = 'sawtooth'; // Sawtooth for more engine-like sound
        osc.frequency.setValueAtTime(freq, audioContext.currentTime);
        
        // Add slight variation to each oscillator
        const variation = (Math.random() - 0.5) * 5;
        osc.frequency.setValueAtTime(freq + variation, audioContext.currentTime);
        
        // Different volumes for each harmonic
        gain.gain.setValueAtTime(0.1 / (i + 1), audioContext.currentTime);
        
        osc.start();
        oscillators.push(osc);
        gainNodes.push(gain);
    });
    
    return {
        oscillators: oscillators,
        gainNodes: gainNodes,
        masterGain: masterGain
    };
}

function updatePlaneSound(plane, soundData) {
    if (!audioContext || !soundData) return;
    
    // Calculate distance from bird to plane
    const dx = plane.mesh.position.x - birdGroup.position.x;
    const dy = plane.mesh.position.y - birdGroup.position.y;
    const dz = plane.mesh.position.z - birdGroup.position.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    
    // Max hearing distance - increased so planes can be heard from farther away
    const maxDistance = 300;
    const minDistance = 20;
    
    if (distance > maxDistance) {
        // Too far, mute the sound
        soundData.masterGain.gain.setValueAtTime(0, audioContext.currentTime);
    } else {
        // Calculate volume based on distance (inverse square law approximation)
        const normalizedDistance = Math.max(0, Math.min(1, (distance - minDistance) / (maxDistance - minDistance)));
        const volume = (1 - normalizedDistance) * 0.15; // Max volume 0.15
        
        soundData.masterGain.gain.setValueAtTime(volume, audioContext.currentTime);
        
        // Slight frequency variation based on speed for more realism
        const speedFactor = 1 + (plane.speed - 1.6) * 0.1;
        soundData.oscillators.forEach((osc, i) => {
            const baseFreq = [80, 120, 160][i];
            osc.frequency.setValueAtTime(baseFreq * speedFactor, audioContext.currentTime);
        });
    }
}

function stopPlaneSound(soundData) {
    if (!soundData) return;
    
    soundData.oscillators.forEach(osc => {
        try {
            osc.stop();
        } catch (e) {
            // Oscillator might already be stopped
        }
    });
}

function createWindmillSound(windmill) {
    if (!audioContext) return null;
    
    // Create a whooshing/rotating sound for windmill blades
    const oscillators = [];
    const gainNodes = [];
    const masterGain = audioContext.createGain();
    masterGain.connect(audioContext.destination);
    masterGain.gain.setValueAtTime(0, audioContext.currentTime);
    
    // Low frequency whoosh (blade rotation)
    const baseFreq = 30; // Low frequency for whooshing sound
    
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    
    osc.connect(gain);
    gain.connect(masterGain);
    
    osc.type = 'sawtooth'; // Sawtooth for whooshing effect
    osc.frequency.setValueAtTime(baseFreq, audioContext.currentTime);
    
    // Add slight variation for more realistic sound
    const variation = (Math.random() - 0.5) * 3;
    osc.frequency.setValueAtTime(baseFreq + variation, audioContext.currentTime);
    
    gain.gain.setValueAtTime(0.08, audioContext.currentTime);
    
    osc.start();
    oscillators.push(osc);
    gainNodes.push(gain);
    
    return {
        oscillators: oscillators,
        gainNodes: gainNodes,
        masterGain: masterGain
    };
}

function updateWindmillSound(windmill, soundData) {
    if (!audioContext || !soundData) return;
    
    // Calculate distance from bird to windmill
    const dx = windmill.x - birdGroup.position.x;
    const dz = windmill.z - birdGroup.position.z;
    const distance = Math.sqrt(dx * dx + dz * dz);
    
    // Max hearing distance for windmill
    const maxDistance = 200;
    const minDistance = 15;
    
    if (distance > maxDistance) {
        // Too far, mute the sound
        soundData.masterGain.gain.setValueAtTime(0, audioContext.currentTime);
    } else {
        // Calculate volume based on distance
        const normalizedDistance = Math.max(0, Math.min(1, (distance - minDistance) / (maxDistance - minDistance)));
        const volume = (1 - normalizedDistance) * 0.1; // Max volume 0.1
        
        soundData.masterGain.gain.setValueAtTime(volume, audioContext.currentTime);
        
        // Slight frequency variation based on rotation speed for more realism
        const speedFactor = 1 + windmill.rotationSpeed * 10;
        soundData.oscillators.forEach((osc, i) => {
            const baseFreq = 30;
            osc.frequency.setValueAtTime(baseFreq * speedFactor, audioContext.currentTime);
        });
    }
}

function stopWindmillSound(soundData) {
    if (!soundData) return;
    
    soundData.oscillators.forEach(osc => {
        try {
            osc.stop();
        } catch (e) {
            // Oscillator might already be stopped
        }
    });
}

// --- Infinite World Chunk System ---
const chunks = new Map(); // Map of "x,z" -> chunk data
let lastChunkX = 0;
let lastChunkZ = 0;

// --- Leaderboard ---
const LEADERBOARD_KEY = 'birdie_leaderboard';
let leaderboard = [];
let pendingScore = null;

function loadLeaderboard() {
    const saved = localStorage.getItem(LEADERBOARD_KEY);
    if (saved) {
        leaderboard = JSON.parse(saved);
    } else {
        leaderboard = [];
    }
}

function saveLeaderboard() {
    localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(leaderboard));
}

function isHighScore(newScore) {
    if (leaderboard.length < 10) return true;
    return newScore > leaderboard[leaderboard.length - 1].score;
}

function addToLeaderboard(name, newScore) {
    leaderboard.push({ name: name, score: newScore });
    leaderboard.sort((a, b) => b.score - a.score);
    if (leaderboard.length > 10) {
        leaderboard = leaderboard.slice(0, 10);
    }
    saveLeaderboard();
}

function displayLeaderboard(showNameInput = false, highlightScore = null) {
    const leaderboardEl = document.getElementById('leaderboard');
    const listEl = document.getElementById('leaderboard-list');
    const nameInputContainer = document.getElementById('name-input-container');
    const closeButton = document.getElementById('close-leaderboard');
    
    listEl.innerHTML = '';
    
    for (let i = 0; i < 10; i++) {
        const li = document.createElement('li');
        if (leaderboard[i]) {
            const isHighlighted = highlightScore !== null && leaderboard[i].score === highlightScore;
            li.innerHTML = `
                <span class="rank">#${i + 1}</span>
                <span class="name">${leaderboard[i].name}</span>
                <span class="score">${leaderboard[i].score}</span>
            `;
            if (isHighlighted) {
                li.style.background = 'rgba(255, 204, 0, 0.3)';
            }
        } else {
            li.innerHTML = `
                <span class="rank">#${i + 1}</span>
                <span class="name">---</span>
                <span class="score">-</span>
            `;
            li.style.opacity = '0.5';
        }
        listEl.appendChild(li);
    }
    
    if (showNameInput) {
        nameInputContainer.classList.remove('hidden');
        closeButton.classList.add('hidden'); // Hide close button when entering name
        document.getElementById('player-name').focus();
    } else {
        nameInputContainer.classList.add('hidden');
        closeButton.classList.remove('hidden'); // Show close button when just viewing
    }
    
    leaderboardEl.classList.remove('hidden');
}

function hideLeaderboard() {
    document.getElementById('leaderboard').classList.add('hidden');
}

function setupLeaderboardUI() {
    loadLeaderboard();
    
    // Show leaderboard button
    document.getElementById('show-leaderboard').addEventListener('click', () => {
        displayLeaderboard(false);
    });
    
    // Close leaderboard button
    document.getElementById('close-leaderboard').addEventListener('click', () => {
        hideLeaderboard();
        pendingScore = null;
    });
    
    // Submit name button
    document.getElementById('submit-name').addEventListener('click', () => {
        const nameInput = document.getElementById('player-name');
        const name = nameInput.value.trim() || 'Anonymous';
        if (pendingScore !== null) {
            addToLeaderboard(name, pendingScore);
            displayLeaderboard(false, pendingScore);
            pendingScore = null;
            nameInput.value = '';
        }
    });
    
    // Enter key to submit
    document.getElementById('player-name').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            document.getElementById('submit-name').click();
        }
    });
}

// --- Scene Setup ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87CEEB);
scene.fog = new THREE.Fog(0x87CEEB, 50, 400); // Increased view distance

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 600); // Increased far plane for better view distance
const renderer = new THREE.WebGLRenderer({ antialias: false }); // Disabled antialiasing for performance
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap; // Changed to BasicShadowMap for better performance
document.body.appendChild(renderer.domElement);

// --- Lights ---
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
dirLight.position.set(100, 200, 100);
dirLight.castShadow = true;
dirLight.shadow.camera.left = -100;
dirLight.shadow.camera.right = 100;
dirLight.shadow.camera.top = 100;
dirLight.shadow.camera.bottom = -100;
dirLight.shadow.mapSize.width = 512; // Reduced shadow map resolution for performance
dirLight.shadow.mapSize.height = 512;
scene.add(dirLight);

// --- Game State ---
const keys = {
    ArrowUp: false,
    ArrowDown: false,
    ArrowLeft: false,
    ArrowRight: false,
    Space: false
};

// --- Chunk System for Infinite World ---
const roadSpacing = 80;
const roadWidth = 16;

function getChunkKey(cx, cz) {
    return `${cx},${cz}`;
}

function getChunkCoords(worldX, worldZ) {
    return {
        cx: Math.floor(worldX / CHUNK_SIZE),
        cz: Math.floor(worldZ / CHUNK_SIZE)
    };
}

function createChunkGround(cx, cz) {
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    
    const groundGeo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE);
    const groundMat = new THREE.MeshStandardMaterial({
        color: 0x4caf50,
        roughness: 0.8
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(offsetX + CHUNK_SIZE / 2, 0, offsetZ + CHUNK_SIZE / 2);
    ground.receiveShadow = true;
    return ground;
}

function createChunkRoads(cx, cz) {
    const objects = [];
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.7 });
    
    // Create roads within this chunk
    for (let x = offsetX; x < offsetX + CHUNK_SIZE; x += roadSpacing) {
        // Vertical road segment
        const roadGeo = new THREE.PlaneGeometry(roadWidth, CHUNK_SIZE);
        const road = new THREE.Mesh(roadGeo, roadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(x, 0.1, offsetZ + CHUNK_SIZE / 2);
        road.receiveShadow = true;
        objects.push(road);
    }
    
    for (let z = offsetZ; z < offsetZ + CHUNK_SIZE; z += roadSpacing) {
        // Horizontal road segment
        const roadGeo = new THREE.PlaneGeometry(CHUNK_SIZE, roadWidth);
        const road = new THREE.Mesh(roadGeo, roadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(offsetX + CHUNK_SIZE / 2, 0.1, z);
        road.receiveShadow = true;
        objects.push(road);
    }
    
    return objects;
}

function isOnRoadInChunk(x, z) {
    const roadHalfWidth = roadWidth / 2 + 8;
    // Check vertical roads
    const nearestVertRoad = Math.round(x / roadSpacing) * roadSpacing;
    if (Math.abs(x - nearestVertRoad) < roadHalfWidth) return true;
    // Check horizontal roads
    const nearestHorizRoad = Math.round(z / roadSpacing) * roadSpacing;
    if (Math.abs(z - nearestHorizRoad) < roadHalfWidth) return true;
    return false;
}

function createChunkObjects(cx, cz, chunkData) {
    const objects = [];
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    
    // Better seeded random generator (mulberry32)
    let seedValue = Math.abs(cx * 374761393 + cz * 668265263) ^ 0x5bd1e995;
    const seededRandom = () => {
        seedValue = (seedValue + 0x6D2B79F5) | 0;
        let t = Math.imul(seedValue ^ (seedValue >>> 15), 1 | seedValue);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    
    // Houses - grid-based placement for even distribution
    const houseSpacing = 40;
    for (let hx = offsetX + 20; hx < offsetX + CHUNK_SIZE - 20; hx += houseSpacing) {
        for (let hz = offsetZ + 20; hz < offsetZ + CHUNK_SIZE - 20; hz += houseSpacing) {
            const jitterX = (seededRandom() - 0.5) * 15;
            const jitterZ = (seededRandom() - 0.5) * 15;
            const finalX = hx + jitterX;
            const finalZ = hz + jitterZ;
            
            if (!isOnRoadInChunk(finalX, finalZ) && seededRandom() > 0.2) {
                const house = createHouseForChunk(finalX, finalZ, seededRandom);
                if (house) {
                    objects.push(house.mesh);
                    chunkData.houses.push(house);
                }
            }
        }
    }
    
    // Trees - grid-based with jitter for even distribution
    const treeSpacing = 30;
    for (let tx = offsetX + 15; tx < offsetX + CHUNK_SIZE - 15; tx += treeSpacing) {
        for (let tz = offsetZ + 15; tz < offsetZ + CHUNK_SIZE - 15; tz += treeSpacing) {
            const jitterX = (seededRandom() - 0.5) * 20;
            const jitterZ = (seededRandom() - 0.5) * 20;
            const x = tx + jitterX;
            const z = tz + jitterZ;
            
            if (!isOnRoadInChunk(x, z)) {
                // Check distance from houses
                let tooClose = false;
                for (const h of chunkData.houses) {
                    if (Math.abs(x - h.x) < 15 && Math.abs(z - h.z) < 15) {
                        tooClose = true;
                        break;
                    }
                }
                
                if (!tooClose && seededRandom() > 0.3) {
                    if (seededRandom() < 0.7) {
                        // 40% chance of square tree, 60% regular tree
                        const isSquare = seededRandom() < 0.4;
                        const tree = createTreeForChunk(x, z, isSquare);
                        objects.push(tree);
                        chunkData.trees.push({ x, z, mesh: tree });
                    } else {
                        const bush = createBushForChunk(x, z);
                        objects.push(bush);
                        chunkData.bushes.push({ x, z, mesh: bush });
                    }
                }
            }
        }
    }
    
    // Additional random bushes to fill gaps
    for (let i = 0; i < 30; i++) {
        const x = offsetX + seededRandom() * CHUNK_SIZE;
        const z = offsetZ + seededRandom() * CHUNK_SIZE;
        
        if (!isOnRoadInChunk(x, z)) {
            let tooClose = false;
            for (const h of chunkData.houses) {
                if (Math.abs(x - h.x) < 10 && Math.abs(z - h.z) < 10) {
                    tooClose = true;
                    break;
                }
            }
            if (!tooClose) {
                const bush = createBushForChunk(x, z);
                objects.push(bush);
                chunkData.bushes.push({ x, z, mesh: bush });
            }
        }
    }
    
    // Windmills - 1-2 per chunk
    const numWindmills = seededRandom() > 0.5 ? 2 : 1;
    for (let w = 0; w < numWindmills; w++) {
        let wmX = offsetX + 50 + seededRandom() * (CHUNK_SIZE - 100);
        let wmZ = offsetZ + 50 + seededRandom() * (CHUNK_SIZE - 100);
        if (!isOnRoadInChunk(wmX, wmZ)) {
            const wm = createWindmillForChunk(wmX, wmZ);
            objects.push(wm.mesh);
            chunkData.windmills.push(wm);
        }
    }
    
    // Cars on roads - more cars
    for (let i = 0; i < 5; i++) {
        if (seededRandom() > 0.3) {
            const car = createCarForChunk(offsetX, offsetZ, seededRandom);
            if (car) {
                objects.push(car.mesh);
                chunkData.cars.push(car);
            }
        }
    }
    
    return objects;
}

function createChunk(cx, cz) {
    const key = getChunkKey(cx, cz);
    if (chunks.has(key)) return;
    
    const chunkData = {
        cx, cz,
        objects: [],
        houses: [],
        trees: [],
        bushes: [],
        windmills: [],
        cars: []
    };
    
    // Create ground
    const ground = createChunkGround(cx, cz);
    scene.add(ground);
    chunkData.objects.push(ground);
    
    // Create roads
    const roads = createChunkRoads(cx, cz);
    roads.forEach(r => {
        scene.add(r);
        chunkData.objects.push(r);
    });
    
    // Create objects (houses, trees, etc.)
    const objects = createChunkObjects(cx, cz, chunkData);
    objects.forEach(o => {
        scene.add(o);
        chunkData.objects.push(o);
    });
    
    chunks.set(key, chunkData);
}

function removeChunk(cx, cz) {
    const key = getChunkKey(cx, cz);
    const chunkData = chunks.get(key);
    if (!chunkData) return;
    
    // Remove all objects from scene
    chunkData.objects.forEach(obj => {
        scene.remove(obj);
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
            if (Array.isArray(obj.material)) {
                obj.material.forEach(m => m.dispose());
            } else {
                obj.material.dispose();
            }
        }
    });
    
    // Remove from global arrays
    chunkData.houses.forEach(h => {
        const idx = houses.indexOf(h);
        if (idx > -1) houses.splice(idx, 1);
    });
    chunkData.cars.forEach(c => {
        const idx = cars.indexOf(c);
        if (idx > -1) cars.splice(idx, 1);
    });
    chunkData.windmills.forEach(w => {
        const idx = windmills.indexOf(w);
        if (idx > -1) windmills.splice(idx, 1);
        
        // Clean up windmill sound
        const soundData = windmillSounds.get(w.mesh);
        if (soundData) {
            stopWindmillSound(soundData);
            windmillSounds.delete(w.mesh);
        }
    });
    
    chunks.delete(key);
}

function updateChunks() {
    const birdPos = birdGroup.position;
    const { cx: currentCX, cz: currentCZ } = getChunkCoords(birdPos.x, birdPos.z);
    
    // Only update if we've moved to a new chunk
    if (currentCX === lastChunkX && currentCZ === lastChunkZ) return;
    
    lastChunkX = currentCX;
    lastChunkZ = currentCZ;
    
    // Create chunks within render distance
    for (let dx = -RENDER_DISTANCE; dx <= RENDER_DISTANCE; dx++) {
        for (let dz = -RENDER_DISTANCE; dz <= RENDER_DISTANCE; dz++) {
            createChunk(currentCX + dx, currentCZ + dz);
        }
    }
    
    // Remove chunks outside render distance
    const chunksToRemove = [];
    chunks.forEach((chunkData, key) => {
        const dx = Math.abs(chunkData.cx - currentCX);
        const dz = Math.abs(chunkData.cz - currentCZ);
        if (dx > RENDER_DISTANCE + 1 || dz > RENDER_DISTANCE + 1) {
            chunksToRemove.push({ cx: chunkData.cx, cz: chunkData.cz });
        }
    });
    
    chunksToRemove.forEach(({ cx, cz }) => removeChunk(cx, cz));
}

// Helper functions for chunk-based object creation
function createNest(x, y, z, isHomeNest = false) {
    const group = new THREE.Group();
    
    // Nest base - brown circular shape made of twigs
    const nestMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
    
    // Outer ring
    const outerGeo = new THREE.TorusGeometry(3, 0.8, 8, 16);
    const outer = new THREE.Mesh(outerGeo, nestMat);
    outer.rotation.x = Math.PI / 2;
    outer.castShadow = true;
    group.add(outer);
    
    // Inner padding
    const innerGeo = new THREE.CylinderGeometry(2.5, 2.5, 0.5, 16);
    const innerMat = new THREE.MeshStandardMaterial({ color: 0xDEB887 }); // Tan/straw color
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.position.y = -0.2;
    inner.castShadow = true;
    group.add(inner);
    
    // Add some twigs sticking out
    for (let i = 0; i < 8; i++) {
        const twigGeo = new THREE.CylinderGeometry(0.1, 0.15, 1.5, 4);
        const twig = new THREE.Mesh(twigGeo, nestMat);
        const angle = (i / 8) * Math.PI * 2;
        twig.position.set(Math.cos(angle) * 2.8, 0.3, Math.sin(angle) * 2.8);
        twig.rotation.z = (Math.random() - 0.5) * 0.5;
        twig.rotation.x = (Math.random() - 0.5) * 0.3;
        group.add(twig);
    }
    
    // If home nest, add a glowing indicator
    if (isHomeNest) {
        const glowGeo = new THREE.SphereGeometry(1, 8, 8);
        const glowMat = new THREE.MeshStandardMaterial({ 
            color: 0xFFFF00, 
            emissive: 0xFFFF00, 
            emissiveIntensity: 0.5,
            transparent: true,
            opacity: 0.6
        });
        const glow = new THREE.Mesh(glowGeo, glowMat);
        glow.position.y = 1;
        group.add(glow);
    }
    
    group.position.set(x, y, z);
    
    const nestData = { 
        mesh: group, 
        x, y, z, 
        radius: 3,
        isHomeNest 
    };
    nests.push(nestData);
    
    return nestData;
}

function createHouseForChunk(x, z, seededRandom) {
    const group = new THREE.Group();
    
    const houseType = seededRandom();
    let width, depth, height, wallColor, roofColor;
    
    if (houseType < 0.33) {
        width = 12; depth = 10; height = 8;
        wallColor = 0xF5DEB3; roofColor = 0x8B4513;
    } else if (houseType < 0.66) {
        width = 10; depth = 12; height = 10;
        wallColor = 0xFFFFFF; roofColor = 0x444444;
    } else {
        width = 14; depth = 10; height = 7;
        wallColor = 0xDEB887; roofColor = 0x8B0000;
    }
    
    const wallMat = new THREE.MeshStandardMaterial({ color: wallColor });
    const wallGeo = new THREE.BoxGeometry(width, height, depth);
    const walls = new THREE.Mesh(wallGeo, wallMat);
    walls.position.y = height / 2;
    walls.castShadow = true;
    group.add(walls);
    
    const roofMat = new THREE.MeshStandardMaterial({ color: roofColor });
    const roofHeight = 4;
    const roofGeo = new THREE.ConeGeometry(Math.max(width, depth) * 0.8, roofHeight, 4);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.y = height + roofHeight / 2;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    group.add(roof);
    
    group.position.set(x, 0, z);
    
    // 10% chance to add a nest on top of the house
    const hasNest = seededRandom() < 0.1;
    let nestData = null;
    if (hasNest) {
        const nestY = height + roofHeight + 0.5;
        nestData = createNest(x, nestY, z, false);
        // Add nest mesh to house group so it moves with house
        group.add(nestData.mesh);
        nestData.mesh.position.set(0, nestY, 0); // Relative to house
        // Update nest world position
        nestData.x = x;
        nestData.y = nestY;
        nestData.z = z;
    }
    
    const houseData = { mesh: group, x, z, width, depth, height: height + roofHeight, hasNest, nestData };
    houses.push(houseData);
    
    return houseData;
}

function createTreeForChunk(x, z, isSquare = false) {
    const group = new THREE.Group();
    
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
    
    if (isSquare) {
        // Square/cubic tree style
        const trunkGeo = new THREE.BoxGeometry(2, 8, 2);
        const trunk = new THREE.Mesh(trunkGeo, trunkMat);
        trunk.position.y = 4;
        trunk.castShadow = true;
        group.add(trunk);
        
        const leavesMat = new THREE.MeshStandardMaterial({ color: 0x228B22 });
        
        // Stack of cubes for leaves
        const leaves1 = new THREE.Mesh(new THREE.BoxGeometry(8, 5, 8), leavesMat);
        leaves1.position.y = 10;
        leaves1.castShadow = true;
        group.add(leaves1);
        
        const leaves2 = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 6), leavesMat);
        leaves2.position.y = 14;
        leaves2.castShadow = true;
        group.add(leaves2);
        
        const leaves3 = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 4), leavesMat);
        leaves3.position.y = 17;
        leaves3.castShadow = true;
        group.add(leaves3);
    } else {
        // Regular cone tree
        const trunkGeo = new THREE.CylinderGeometry(0.8, 1.2, 6, 8);
        const trunk = new THREE.Mesh(trunkGeo, trunkMat);
        trunk.position.y = 3;
        trunk.castShadow = true;
        group.add(trunk);
        
        const leavesMat = new THREE.MeshStandardMaterial({ color: 0x228B22 });
        const leaves1 = new THREE.Mesh(new THREE.ConeGeometry(4.5, 6, 8), leavesMat);
        leaves1.position.y = 9;
        leaves1.castShadow = true;
        group.add(leaves1);
        
        const leaves2 = new THREE.Mesh(new THREE.ConeGeometry(3.5, 5, 8), leavesMat);
        leaves2.position.y = 13;
        leaves2.castShadow = true;
        group.add(leaves2);
    }
    
    group.position.set(x, 0, z);
    
    // Store tree data for collision
    const treeData = {
        mesh: group,
        x: x,
        z: z,
        radius: isSquare ? 4 : 2.5,
        height: isSquare ? 18 : 15
    };
    trees.push(treeData);
    
    return group;
}

function createBushForChunk(x, z) {
    const group = new THREE.Group();
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x2E8B2E });
    
    for (let i = 0; i < 3; i++) {
        const size = 1.5 + Math.random();
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 8), bushMat);
        sphere.position.set((Math.random() - 0.5) * 2, size * 0.7, (Math.random() - 0.5) * 2);
        sphere.castShadow = true;
        group.add(sphere);
    }
    
    group.position.set(x, 0, z);
    return group;
}

function createWindmillForChunk(x, z) {
    const group = new THREE.Group();
    
    const towerHeight = 60;
    const towerGeo = new THREE.CylinderGeometry(1.5, 3, towerHeight, 8);
    const towerMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF });
    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.position.y = towerHeight / 2;
    tower.castShadow = true;
    group.add(tower);
    
    const nacelleGeo = new THREE.BoxGeometry(8, 4, 4);
    const nacelleMat = new THREE.MeshStandardMaterial({ color: 0xDDDDDD });
    const nacelle = new THREE.Mesh(nacelleGeo, nacelleMat);
    nacelle.position.set(2, towerHeight, 0);
    group.add(nacelle);
    
    const bladesGroup = new THREE.Group();
    bladesGroup.position.set(7, towerHeight, 0);
    
    const bladeLength = 35;
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF });
    
    for (let i = 0; i < 3; i++) {
        const bladeGeo = new THREE.BoxGeometry(1, bladeLength, 3);
        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        blade.position.y = bladeLength / 2;
        blade.castShadow = true;
        
        const bladeHolder = new THREE.Group();
        bladeHolder.add(blade);
        bladeHolder.rotation.x = (i * Math.PI * 2) / 3;
        bladesGroup.add(bladeHolder);
    }
    
    group.add(bladesGroup);
    group.position.set(x, 0, z);
    
    const wmData = {
        mesh: group,
        blades: bladesGroup,
        x, z,
        height: towerHeight,
        bladeLength,
        rotationSpeed: 0.02 + Math.random() * 0.02
    };
    windmills.push(wmData);
    
    // Create windmill sound
    if (audioContext) {
        const soundData = createWindmillSound(wmData);
        if (soundData) {
            windmillSounds.set(group, soundData);
        }
    }
    
    return wmData;
}

function createCarForChunk(offsetX, offsetZ, seededRandom) {
    const group = new THREE.Group();
    
    // Randomly pick a road - roads are at multiples of roadSpacing
    // Vertical roads: fixed X position, car drives along Z
    // Horizontal roads: fixed Z position, car drives along X
    const onVerticalRoad = seededRandom() > 0.5;
    let x, z, rotation;
    
    if (onVerticalRoad) {
        // Car on vertical road (fixed X, drives along Z)
        // Find nearest road X position
        const roadX = Math.round((offsetX + CHUNK_SIZE / 2) / roadSpacing) * roadSpacing;
        x = roadX;
        z = offsetZ + seededRandom() * CHUNK_SIZE;
        // Car model faces +X, so rotate 90° to face +Z or -Z
        rotation = seededRandom() > 0.5 ? -Math.PI / 2 : Math.PI / 2;
    } else {
        // Car on horizontal road (fixed Z, drives along X)
        // Find nearest road Z position
        const roadZ = Math.round((offsetZ + CHUNK_SIZE / 2) / roadSpacing) * roadSpacing;
        x = offsetX + seededRandom() * CHUNK_SIZE;
        z = roadZ;
        // Car model faces +X, so 0 for +X direction, PI for -X direction
        rotation = seededRandom() > 0.5 ? 0 : Math.PI;
    }
    
    const colors = [0xFF0000, 0x0000FF, 0x00FF00, 0xFFFF00, 0xFF00FF, 0x00FFFF, 0xFFFFFF, 0x000000];
    const carColor = colors[Math.floor(seededRandom() * colors.length)];
    
    const bodyMat = new THREE.MeshStandardMaterial({ color: carColor });
    const bodyGeo = new THREE.BoxGeometry(6, 2.5, 3.5);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 1.5;
    body.castShadow = true;
    group.add(body);
    
    const cabinGeo = new THREE.BoxGeometry(3.5, 2, 3);
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x87CEEB, transparent: true, opacity: 0.7 });
    const cabin = new THREE.Mesh(cabinGeo, cabinMat);
    cabin.position.set(-0.5, 3.25, 0);
    group.add(cabin);
    
    // Headlights
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xFFFF00, emissive: 0xFFFF00, emissiveIntensity: 0.5 });
    const lightGeo = new THREE.BoxGeometry(0.3, 0.5, 0.8);
    const leftLight = new THREE.Mesh(lightGeo, lightMat);
    leftLight.position.set(3, 1.5, 1.2);
    group.add(leftLight);
    const rightLight = new THREE.Mesh(lightGeo, lightMat);
    rightLight.position.set(3, 1.5, -1.2);
    group.add(rightLight);
    
    group.position.set(x, 0, z);
    group.rotation.y = rotation;
    
    const carData = {
        mesh: group,
        speed: 0.15 + seededRandom() * 0.15,
        direction: rotation
    };
    cars.push(carData);
    
    return carData;
}

function initializeChunks() {
    // Create initial chunks around origin
    for (let dx = -RENDER_DISTANCE; dx <= RENDER_DISTANCE; dx++) {
        for (let dz = -RENDER_DISTANCE; dz <= RENDER_DISTANCE; dz++) {
            createChunk(dx, dz);
        }
    }
}

// --- Bird ---
const birdGroup = new THREE.Group();
const birdVelocity = new THREE.Vector3(0, 0, 0);
let birdSpeed = 0;

function createBird() {
    // Body
    const bodyGeo = new THREE.BoxGeometry(1, 1, 1);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xFFD700 }); // Yellow
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = true;
    birdGroup.add(body);

    // Beak
    const beakGeo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
    const beakMat = new THREE.MeshStandardMaterial({ color: 0xFFA500 }); // Orange
    const beak = new THREE.Mesh(beakGeo, beakMat);
    beak.position.set(0, 0, 0.6); // Front
    beak.castShadow = true;
    birdGroup.add(beak);

    // Wings (with animation)
    const wingGeo = new THREE.BoxGeometry(1.2, 0.2, 0.6);
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xFFD700 });
    const leftWing = new THREE.Mesh(wingGeo, wingMat);
    leftWing.position.set(-0.8, 0, 0);
    birdGroup.add(leftWing);
    birdWings.left = leftWing;

    const rightWing = new THREE.Mesh(wingGeo, wingMat);
    rightWing.position.set(0.8, 0, 0);
    birdGroup.add(rightWing);
    birdWings.right = rightWing;

    // Eyes
    const eyeGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x000000 });
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.3, 0.2, 0.51);
    birdGroup.add(leftEye);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.3, 0.2, 0.51);
    birdGroup.add(rightEye);

    // Tail feathers - bigger tails
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xFFD700 }); // Yellow like body
    
    // Center tail feather
    const tailGeo1 = new THREE.BoxGeometry(0.3, 0.15, 1.4);
    const tailCenter = new THREE.Mesh(tailGeo1, tailMat);
    tailCenter.position.set(0, 0, -1.1);
    tailCenter.castShadow = true;
    birdGroup.add(tailCenter);
    
    // Left tail feather
    const tailGeo2 = new THREE.BoxGeometry(0.25, 0.12, 1.1);
    const tailLeft = new THREE.Mesh(tailGeo2, tailMat);
    tailLeft.position.set(-0.35, 0, -1.0);
    tailLeft.rotation.y = 0.25; // Slight angle outward
    tailLeft.castShadow = true;
    birdGroup.add(tailLeft);
    
    // Right tail feather
    const tailRight = new THREE.Mesh(tailGeo2, tailMat);
    tailRight.position.set(0.35, 0, -1.0);
    tailRight.rotation.y = -0.25; // Slight angle outward
    tailRight.castShadow = true;
    birdGroup.add(tailRight);

    scene.add(birdGroup);
    birdGroup.position.set(0, 18, 0); // Start in nest (will be repositioned after world creation)
}

// --- World Generation ---
function createWorld() {
    // Initialize the chunk-based infinite world
    initializeChunks();
    
    // No nest at spawn - bird just starts in the air
    // Nests are only on houses
    
    // Clouds (these are global, not per-chunk)
    // Reduced clouds
    for (let i = 0; i < 80; i++) {
        createCloud();
    }
    
    // Create planes (these fly globally)
    createPlanes();
}

function createRoads() {
    const roadMat = new THREE.MeshStandardMaterial({
        color: 0x333333,
        roughness: 0.7
    });

    // Create a denser grid of roads
    const roadSpacing = 80; // Bigger road grid - increased spacing
    const roadWidth = 16; // Wider roads

    // Horizontal roads (running along Z-axis) - create grid at different x positions
    for (let x = -WORLD_SIZE / 2; x <= WORLD_SIZE / 2; x += roadSpacing) {
        for (let z = -WORLD_SIZE / 2; z <= WORLD_SIZE / 2; z += roadSpacing) {
            // Main road segment
            const roadGeo = new THREE.PlaneGeometry(roadWidth, roadSpacing);
            const road = new THREE.Mesh(roadGeo, roadMat);
            road.rotation.x = -Math.PI / 2;
            road.position.set(x, 0.1, z);
            road.receiveShadow = true;
            scene.add(road);
        }
    }

    // Vertical roads (running along X-axis) - create grid at different z positions
    for (let x = -WORLD_SIZE / 2; x <= WORLD_SIZE / 2; x += roadSpacing) {
        for (let z = -WORLD_SIZE / 2; z <= WORLD_SIZE / 2; z += roadSpacing) {
            // Main road segment
            const roadGeo = new THREE.PlaneGeometry(roadSpacing, roadWidth);
            const road = new THREE.Mesh(roadGeo, roadMat);
            road.rotation.x = -Math.PI / 2;
            road.position.set(x, 0.1, z);
            road.receiveShadow = true;
            scene.add(road);
        }
    }

    return roadSpacing; // Return spacing for neighborhood generation
}

// Check if a house would overlap with existing houses
function canPlaceHouse(x, z, minDistance = 25) {
    for (const house of houses) {
        const dx = Math.abs(x - house.x);
        const dz = Math.abs(z - house.z);
        // Check if too close to existing house
        if (dx < minDistance && dz < minDistance) {
            return false;
        }
    }
    return true;
}

// Check if position is on or too close to any road
function isOnRoad(posX, posZ, roadSpacing, minDistance) {
    // Check all vertical roads (at x positions)
    for (let roadX = -WORLD_SIZE / 2; roadX <= WORLD_SIZE / 2; roadX += roadSpacing) {
        if (Math.abs(posX - roadX) < minDistance) {
            return true;
        }
    }
    // Check all horizontal roads (at z positions)
    for (let roadZ = -WORLD_SIZE / 2; roadZ <= WORLD_SIZE / 2; roadZ += roadSpacing) {
        if (Math.abs(posZ - roadZ) < minDistance) {
            return true;
        }
    }
    return false;
}

function createNeighborhoods(roadSpacing) {
    const houseSpacing = 35; // Reduced spacing for more houses
    const roadWidth = 16; // Wider roads
    const roadHalfWidth = roadWidth / 2;
    const minDistanceFromRoad = roadHalfWidth + 15; // Houses must be this far from road center
    const minHouseDistance = 26; // Minimum distance between houses
    
    // Create houses in a grid pattern, but only where not on roads
    for (let houseX = -WORLD_SIZE / 2 + 50; houseX < WORLD_SIZE / 2 - 50; houseX += houseSpacing) {
        for (let houseZ = -WORLD_SIZE / 2 + 50; houseZ < WORLD_SIZE / 2 - 50; houseZ += houseSpacing) {
            // Check if this position is NOT on any road
            if (!isOnRoad(houseX, houseZ, roadSpacing, minDistanceFromRoad)) {
                // Check if not too close to other houses
                if (canPlaceHouse(houseX, houseZ, minHouseDistance)) {
                    // Add some randomness to position
                    const offsetX = (Math.random() - 0.5) * 10;
                    const offsetZ = (Math.random() - 0.5) * 10;
                    const finalX = houseX + offsetX;
                    const finalZ = houseZ + offsetZ;
                    
                    // Double check the offset position is still valid
                    if (!isOnRoad(finalX, finalZ, roadSpacing, minDistanceFromRoad)) {
                        createHouse(finalX, finalZ);
                    }
                }
            }
        }
    }
}

function createTree(x, z) {
    const group = new THREE.Group();

    // Trunk - 1.5x bigger
    const trunkGeo = new THREE.BoxGeometry(2.25, 9, 2.25);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 4.5;
    trunk.castShadow = true;
    group.add(trunk);

    // Leaves - 1.5x bigger
    const leavesGeo = new THREE.BoxGeometry(9, 9, 9);
    const leavesMat = new THREE.MeshStandardMaterial({ color: 0x228B22 });
    const leaves = new THREE.Mesh(leavesGeo, leavesMat);
    leaves.position.y = 11.25;
    leaves.castShadow = true;
    group.add(leaves);

    group.position.set(x, 0, z);
    scene.add(group);
    
    // Track tree position for spacing
    trees.push({ x: x, z: z });
}

function createHouse(x, z) {
    const group = new THREE.Group();
    const houseType = Math.random();

    if (houseType < 0.33) {
        // Type 1: Classic house with pyramid roof - 1.5x bigger
        const baseWidth = 18;
        const baseHeight = 15;
        const baseDepth = 18;

    // Base
        const baseGeo = new THREE.BoxGeometry(baseWidth, baseHeight, baseDepth);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xCCCCCC });
    const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = baseHeight / 2;
    base.castShadow = true;
    group.add(base);

        // Pyramid roof - sits directly on top of base
        const roofRadius = baseWidth * 0.75; // Roof covers the base
        const roofHeight = 9;
        const roofGeo = new THREE.ConeGeometry(roofRadius, roofHeight, 4);
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xA52A2A });
    const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.rotation.y = Math.PI / 4; // Rotate 45 degrees to align corners with square base
        roof.position.y = baseHeight + roofHeight / 2; // Sits on top of base
    roof.castShadow = true;
    group.add(roof);
        
    } else if (houseType < 0.66) {
        // Type 2: Modern flat-roof house - 1.5x bigger
        const baseWidth = 18;
        const baseHeight = 12;
        const baseDepth = 18;
        
        // Base
        const baseGeo = new THREE.BoxGeometry(baseWidth, baseHeight, baseDepth);
        const baseMat = new THREE.MeshStandardMaterial({ color: 0xE0E0E0 });
        const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = baseHeight / 2;
        base.castShadow = true;
        group.add(base);

        // Flat roof - sits directly on top of base
        const roofThickness = 0.75;
        const roofGeo = new THREE.BoxGeometry(baseWidth + 1.5, roofThickness, baseDepth + 1.5);
        const roofMat = new THREE.MeshStandardMaterial({ color: 0x555555 });
        const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.position.y = baseHeight + roofThickness / 2; // Sits on top of base
        roof.castShadow = true;
        group.add(roof);

        // Window
        const windowGeo = new THREE.BoxGeometry(3.75, 3.75, 0.1);
        const windowMat = new THREE.MeshStandardMaterial({ color: 0x87CEEB, emissive: 0x444444 });
        const window = new THREE.Mesh(windowGeo, windowMat);
        window.position.set(0, baseHeight / 2, baseDepth / 2 + 0.1);
        group.add(window);
        
    } else {
        // Type 3: Cottage with gabled roof - 1.5x bigger
        const baseWidth = 15;
        const baseHeight = 12;
        const baseDepth = 18;
        
        // Base
        const baseGeo = new THREE.BoxGeometry(baseWidth, baseHeight, baseDepth);
        const baseMat = new THREE.MeshStandardMaterial({ color: 0xD2B48C });
        const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = baseHeight / 2;
        base.castShadow = true;
        group.add(base);

        // Gabled roof using BufferGeometry for proper triangular prism - 1.5x bigger
        const roofMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
        const roofPeakHeight = 7.5;
        const roofOverhang = 1.5;
        const roofHalfWidth = baseWidth / 2 + roofOverhang;
        const roofHalfDepth = baseDepth / 2 + roofOverhang;
        
        // Create vertices for triangular prism roof
        const vertices = new Float32Array([
            // Front triangle
            -roofHalfWidth, 0, roofHalfDepth,  // bottom left
            roofHalfWidth, 0, roofHalfDepth,   // bottom right
            0, roofPeakHeight, roofHalfDepth,  // top
            
            // Back triangle
            -roofHalfWidth, 0, -roofHalfDepth, // bottom left
            0, roofPeakHeight, -roofHalfDepth, // top
            roofHalfWidth, 0, -roofHalfDepth,  // bottom right
            
            // Left slope
            -roofHalfWidth, 0, roofHalfDepth,
            0, roofPeakHeight, roofHalfDepth,
            0, roofPeakHeight, -roofHalfDepth,
            -roofHalfWidth, 0, -roofHalfDepth,
            
            // Right slope
            roofHalfWidth, 0, roofHalfDepth,
            roofHalfWidth, 0, -roofHalfDepth,
            0, roofPeakHeight, -roofHalfDepth,
            0, roofPeakHeight, roofHalfDepth,
            
            // Bottom
            -roofHalfWidth, 0, roofHalfDepth,
            -roofHalfWidth, 0, -roofHalfDepth,
            roofHalfWidth, 0, -roofHalfDepth,
            roofHalfWidth, 0, roofHalfDepth,
        ]);
        
        const indices = [
            // Front triangle
            0, 1, 2,
            // Back triangle
            3, 4, 5,
            // Left slope
            6, 7, 8, 6, 8, 9,
            // Right slope
            10, 11, 12, 10, 12, 13,
            // Bottom
            14, 15, 16, 14, 16, 17
        ];
        
        const roofGeo = new THREE.BufferGeometry();
        roofGeo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
        roofGeo.setIndex(indices);
        roofGeo.computeVertexNormals();
        
        const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.position.y = baseHeight;
        roof.castShadow = true;
        group.add(roof);

        // Chimney - 1.5x bigger
        const chimneyWidth = 1.8;
        const chimneyHeight = 4.5;
        const chimneyGeo = new THREE.BoxGeometry(chimneyWidth, chimneyHeight, chimneyWidth);
        const chimneyMat = new THREE.MeshStandardMaterial({ color: 0x696969 });
        const chimney = new THREE.Mesh(chimneyGeo, chimneyMat);
        chimney.position.set(baseWidth / 4, baseHeight + roofPeakHeight / 2 + chimneyHeight / 2, -baseDepth / 4);
        chimney.castShadow = true;
        group.add(chimney);
    }

    group.position.set(x, 0, z);
    scene.add(group);
    
    // Store house for collision detection - 1.5x bigger
    houses.push({
        x: x,
        z: z,
        width: houseType < 0.33 ? 18 : (houseType < 0.66 ? 18 : 15),
        depth: houseType < 0.33 ? 18 : (houseType < 0.66 ? 18 : 18),
        height: houseType < 0.33 ? 24 : (houseType < 0.66 ? 12.75 : 19.5)
    });
}

function createBush(x, z) {
    const group = new THREE.Group();
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x2d5016 });
    
    // Create multiple small spheres for a bush - 1.5x bigger
    const bushCount = Math.floor(Math.random() * 4) + 3; // 3-6 parts
    for (let i = 0; i < bushCount; i++) {
        const size = Math.random() * 2.25 + 1.2; // 1.5x bigger
        const bushGeo = new THREE.SphereGeometry(size, 8, 8);
        const bush = new THREE.Mesh(bushGeo, bushMat);
        bush.position.set(
            (Math.random() - 0.5) * 3, // 1.5x spread
            size * 0.6,
            (Math.random() - 0.5) * 3  // 1.5x spread
        );
        bush.castShadow = true;
        group.add(bush);
    }

    group.position.set(x, 0, z);
    scene.add(group);
    
    // Track bush position for spacing
    bushes.push({ x: x, z: z });
}

function createCars(roadSpacing) {
    const carColors = [0xFF0000, 0x0000FF, 0x00FF00, 0xFFFF00, 0xFF00FF, 0x00FFFF, 0xFFFFFF, 0x000000];
    
    // Create cars on horizontal roads (moving along X)
    for (let roadX = -WORLD_SIZE / 2; roadX <= WORLD_SIZE / 2; roadX += roadSpacing) {
        // Add a few cars per road
        const numCars = Math.floor(Math.random() * 3) + 2;
        for (let i = 0; i < numCars; i++) {
            const startZ = (Math.random() - 0.5) * WORLD_SIZE * 0.8;
            const direction = Math.random() > 0.5 ? 1 : -1;
            createCar(roadX, startZ, 'horizontal', direction, carColors[Math.floor(Math.random() * carColors.length)]);
        }
    }
    
    // Create cars on vertical roads (moving along Z)
    for (let roadZ = -WORLD_SIZE / 2; roadZ <= WORLD_SIZE / 2; roadZ += roadSpacing) {
        // Add a few cars per road
        const numCars = Math.floor(Math.random() * 3) + 2;
        for (let i = 0; i < numCars; i++) {
            const startX = (Math.random() - 0.5) * WORLD_SIZE * 0.8;
            const direction = Math.random() > 0.5 ? 1 : -1;
            createCar(startX, roadZ, 'vertical', direction, carColors[Math.floor(Math.random() * carColors.length)]);
        }
    }
}

function createCar(x, z, roadType, direction, color) {
    const carGroup = new THREE.Group();
    
    // Car body - 1.5x bigger
    const bodyGeo = new THREE.BoxGeometry(4.5, 2.25, 7.5);
    const bodyMat = new THREE.MeshStandardMaterial({ color: color });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 1.5;
    body.castShadow = true;
    carGroup.add(body);
    
    // Car roof/cabin - 1.5x bigger
    const cabinGeo = new THREE.BoxGeometry(3.75, 1.8, 3.75);
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
    const cabin = new THREE.Mesh(cabinGeo, cabinMat);
    cabin.position.y = 3.15;
    cabin.position.z = -0.45;
    cabin.castShadow = true;
    carGroup.add(cabin);
    
    // Wheels - 1.5x bigger
    const wheelGeo = new THREE.CylinderGeometry(0.75, 0.75, 0.45, 8);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    
    const wheelPositions = [
        { x: -1.95, y: 0.75, z: 2.25 },
        { x: 1.95, y: 0.75, z: 2.25 },
        { x: -1.95, y: 0.75, z: -2.25 },
        { x: 1.95, y: 0.75, z: -2.25 }
    ];
    
    wheelPositions.forEach(pos => {
        const wheel = new THREE.Mesh(wheelGeo, wheelMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(pos.x, pos.y, pos.z);
        carGroup.add(wheel);
    });
    
    // Headlights - 1.5x bigger (at front +Z)
    const lightGeo = new THREE.BoxGeometry(0.6, 0.45, 0.15);
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xFFFF00, emissive: 0xFFFF00, emissiveIntensity: 0.5 });
    const leftLight = new THREE.Mesh(lightGeo, lightMat);
    leftLight.position.set(-1.2, 1.2, 3.83);
    carGroup.add(leftLight);
    const rightLight = new THREE.Mesh(lightGeo, lightMat);
    rightLight.position.set(1.2, 1.2, 3.83);
    carGroup.add(rightLight);
    
    // Tail lights (at back -Z) - red
    const tailLightGeo = new THREE.BoxGeometry(0.6, 0.45, 0.15);
    const tailLightMat = new THREE.MeshStandardMaterial({ color: 0xFF0000, emissive: 0xFF0000, emissiveIntensity: 0.3 });
    const leftTail = new THREE.Mesh(tailLightGeo, tailLightMat);
    leftTail.position.set(-1.2, 1.2, -3.83);
    carGroup.add(leftTail);
    const rightTail = new THREE.Mesh(tailLightGeo, tailLightMat);
    rightTail.position.set(1.2, 1.2, -3.83);
    carGroup.add(rightTail);
    
    carGroup.position.set(x, 0, z);
    
    // Rotate car based on road type and direction
    // Car model faces +Z by default (headlights at +Z)
    // Cars should always drive in the direction of headlights
    if (roadType === 'horizontal') {
        // Horizontal roads: cars move along Z axis
        // direction > 0 means moving in +Z, so face +Z (no rotation)
        // direction < 0 means moving in -Z, so face -Z (rotate 180)
        carGroup.rotation.y = direction > 0 ? 0 : Math.PI;
    } else {
        // Vertical roads: cars move along X axis
        // direction > 0 means moving in +X, so face +X (rotate -90)
        // direction < 0 means moving in -X, so face -X (rotate +90)
        carGroup.rotation.y = direction > 0 ? -Math.PI / 2 : Math.PI / 2;
    }
    
    scene.add(carGroup);
    
    // Store car data for movement and collision
    cars.push({
        mesh: carGroup,
        roadType: roadType,
        direction: direction,
        speed: Math.random() * 0.2 + 0.15, // Slightly faster
        roadPosition: roadType === 'horizontal' ? x : z
    });
}

function updateCars() {
    cars.forEach(car => {
        // Cars always move forward in the direction they're facing (toward headlights)
        // Car model is built with front (headlights) at +X
        const forward = new THREE.Vector3(1, 0, 0); // Car model faces +X
        forward.applyAxisAngle(new THREE.Vector3(0, 1, 0), car.mesh.rotation.y);
        
        // Move car forward
        car.mesh.position.x += forward.x * car.speed;
        car.mesh.position.z += forward.z * car.speed;
    });
}

function createWindmill(x, z) {
    const group = new THREE.Group();
    
    // Tower - tall white pole
    const towerHeight = 60;
    const towerGeo = new THREE.CylinderGeometry(1.5, 3, towerHeight, 8);
    const towerMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF });
    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.position.y = towerHeight / 2;
    tower.castShadow = true;
    group.add(tower);
    
    // Nacelle (hub housing)
    const nacelleGeo = new THREE.BoxGeometry(8, 4, 4);
    const nacelleMat = new THREE.MeshStandardMaterial({ color: 0xDDDDDD });
    const nacelle = new THREE.Mesh(nacelleGeo, nacelleMat);
    nacelle.position.set(2, towerHeight, 0);
    nacelle.castShadow = true;
    group.add(nacelle);
    
    // Blade hub
    const hubGeo = new THREE.CylinderGeometry(1.5, 1.5, 2, 8);
    const hubMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
    const hub = new THREE.Mesh(hubGeo, hubMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.set(6, towerHeight, 0);
    group.add(hub);
    
    // Blades group (will rotate around X axis - blades in Y-Z plane)
    const bladesGroup = new THREE.Group();
    bladesGroup.position.set(7, towerHeight, 0);
    
    const bladeLength = 35;
    const bladeWidth = 3;
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF });
    
    for (let i = 0; i < 3; i++) {
        // Blade extends in Y direction, thin in X, width in Z
        const bladeGeo = new THREE.BoxGeometry(1, bladeLength, bladeWidth);
        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        blade.position.y = bladeLength / 2; // Extend upward from center
        blade.castShadow = true;
        
        const bladeHolder = new THREE.Group();
        bladeHolder.add(blade);
        bladeHolder.rotation.x = (i * Math.PI * 2) / 3; // Spread 3 blades around X axis
        bladesGroup.add(bladeHolder);
    }
    
    group.add(bladesGroup);
    
    group.position.set(x, 0, z);
    scene.add(group);
    
    const windmillObj = {
        mesh: group,
        blades: bladesGroup,
        x: x,
        z: z,
        height: towerHeight,
        bladeLength: bladeLength,
        rotationSpeed: 0.02 + Math.random() * 0.02
    };
    
    windmills.push(windmillObj);
    
    // Create windmill sound
    if (audioContext) {
        const soundData = createWindmillSound(windmillObj);
        if (soundData) {
            windmillSounds.set(group, soundData);
        }
    }
}

function createWindmills(roadSpacing) {
    // Create 8-12 windmills scattered around the world
    const windmillCount = 8 + Math.floor(Math.random() * 5);
    
    for (let i = 0; i < windmillCount; i++) {
        let x, z;
        let attempts = 0;
        let isValidPosition = false;
        
        while (!isValidPosition && attempts < 50) {
            x = (Math.random() - 0.5) * WORLD_SIZE * 0.8;
            z = (Math.random() - 0.5) * WORLD_SIZE * 0.8;
            
            // Check not on road
            let onRoad = false;
            for (let roadX = -WORLD_SIZE / 2; roadX <= WORLD_SIZE / 2; roadX += roadSpacing) {
                if (Math.abs(x - roadX) < 20) {
                    onRoad = true;
                    break;
                }
            }
            for (let roadZ = -WORLD_SIZE / 2; roadZ <= WORLD_SIZE / 2; roadZ += roadSpacing) {
                if (Math.abs(z - roadZ) < 20) {
                    onRoad = true;
                    break;
                }
            }
            
            // Check not too close to houses
            let tooCloseToHouse = false;
            for (const house of houses) {
                const dx = Math.abs(x - house.x);
                const dz = Math.abs(z - house.z);
                if (dx < 40 && dz < 40) {
                    tooCloseToHouse = true;
                    break;
                }
            }
            
            // Check not too close to other windmills
            let tooCloseToWindmill = false;
            for (const wm of windmills) {
                const dx = Math.abs(x - wm.x);
                const dz = Math.abs(z - wm.z);
                if (dx < 100 && dz < 100) {
                    tooCloseToWindmill = true;
                    break;
                }
            }
            
            isValidPosition = !onRoad && !tooCloseToHouse && !tooCloseToWindmill;
            attempts++;
        }
        
        if (isValidPosition) {
            createWindmill(x, z);
        }
    }
}

function updateWindmills() {
    windmills.forEach(wm => {
        wm.blades.rotation.x += wm.rotationSpeed; // Rotate around X axis (facing forward)
        
        // Update windmill sound based on distance
        const soundData = windmillSounds.get(wm.mesh);
        if (soundData) {
            updateWindmillSound(wm, soundData);
        }
    });
}

function createPlane() {
    const group = new THREE.Group();
    
    // All white material
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF });
    
    // Fuselage (body) - 4x bigger
    const bodyGeo = new THREE.CylinderGeometry(6, 6, 60, 8);
    const body = new THREE.Mesh(bodyGeo, whiteMat);
    body.rotation.z = Math.PI / 2;
    body.castShadow = true;
    group.add(body);
    
    // Nose cone - 4x bigger
    const noseGeo = new THREE.ConeGeometry(6, 16, 8);
    const nose = new THREE.Mesh(noseGeo, whiteMat);
    nose.rotation.z = -Math.PI / 2;
    nose.position.x = 36;
    group.add(nose);
    
    // Tail - 4x bigger
    const tailGeo = new THREE.ConeGeometry(6, 12, 8);
    const tail = new THREE.Mesh(tailGeo, whiteMat);
    tail.rotation.z = Math.PI / 2;
    tail.position.x = -32;
    group.add(tail);
    
    // Wings - 4x bigger
    const wingGeo = new THREE.BoxGeometry(12, 2, 80);
    const wings = new THREE.Mesh(wingGeo, whiteMat);
    wings.castShadow = true;
    group.add(wings);
    
    // Tail wing (horizontal stabilizer) - 4x bigger
    const tailWingGeo = new THREE.BoxGeometry(8, 1.2, 32);
    const tailWing = new THREE.Mesh(tailWingGeo, whiteMat);
    tailWing.position.x = -24;
    group.add(tailWing);
    
    // Vertical stabilizer - 4x bigger
    const vStabGeo = new THREE.BoxGeometry(8, 20, 1.2);
    const vStab = new THREE.Mesh(vStabGeo, whiteMat);
    vStab.position.set(-24, 10, 0);
    group.add(vStab);
    
    // Random starting position and direction
    const angle = Math.random() * Math.PI * 2;
    const height = 80 + Math.random() * 160; // Height 80-240 (doubled for higher flight)
    const x = (Math.random() - 0.5) * WORLD_SIZE * 0.6;
    const z = (Math.random() - 0.5) * WORLD_SIZE * 0.6;
    
    group.position.set(x, height, z);
    group.rotation.y = angle;
    
    scene.add(group);
    
    const planeObj = {
        mesh: group,
        speed: 1.6 + Math.random() * 0.8, // Speed 1.6-2.4 (2x faster)
        turnRate: (Math.random() - 0.5) * 0.005, // Slight turning
        x: x,
        z: z,
        height: height
    };
    
    planes.push(planeObj);
    
    // Create engine sound for this plane
    if (audioContext) {
        const soundData = createPlaneSound(planeObj);
        if (soundData) {
            planeSounds.set(group, soundData);
        }
    }
}

function createPlanes() {
    // Create 5-8 planes
    const planeCount = 2 + Math.floor(Math.random() * 2); // 2-3 planes
    
    for (let i = 0; i < planeCount; i++) {
        createPlane();
    }
}

function updatePlanes() {
    const birdX = birdGroup.position.x;
    const birdZ = birdGroup.position.z;
    const planeRange = 600; // Distance to keep planes within
    
    planes.forEach(plane => {
        // Move forward
        const forward = new THREE.Vector3(1, 0, 0);
        forward.applyQuaternion(plane.mesh.quaternion);
        
        plane.mesh.position.x += forward.x * plane.speed;
        plane.mesh.position.z += forward.z * plane.speed;
        
        // Slight turning
        plane.mesh.rotation.y += plane.turnRate;
        
        // Reposition planes that get too far from bird
        const dx = plane.mesh.position.x - birdX;
        const dz = plane.mesh.position.z - birdZ;
        
        if (Math.abs(dx) > planeRange) {
            plane.mesh.position.x = birdX - Math.sign(dx) * (planeRange * 0.6 + Math.random() * planeRange * 0.3);
        }
        if (Math.abs(dz) > planeRange) {
            plane.mesh.position.z = birdZ - Math.sign(dz) * (planeRange * 0.6 + Math.random() * planeRange * 0.3);
        }
        
        // Update plane engine sound based on distance
        const soundData = planeSounds.get(plane.mesh);
        if (soundData) {
            updatePlaneSound(plane, soundData);
        }
    });
}

function createCloud(centerX = 0, centerZ = 0) {
    const group = new THREE.Group();
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0.9 });

    // 3x bigger clouds
    const numChunks = Math.floor(Math.random() * 4) + 4; // More chunks
    for (let i = 0; i < numChunks; i++) {
        const size = (Math.random() * 5 + 3) * 3; // 3x bigger: 9-24 instead of 3-8
        const geo = new THREE.BoxGeometry(size, size, size);
        const mesh = new THREE.Mesh(geo, cloudMat);
        mesh.position.set(
            (Math.random() - 0.5) * 30, // 3x spread
            (Math.random() - 0.5) * 15, // 3x spread
            (Math.random() - 0.5) * 30  // 3x spread
        );
        group.add(mesh);
    }

    const cloudRange = 800; // Range around player
    group.position.set(
        centerX + (Math.random() - 0.5) * cloudRange,
        Math.random() * 140 + 60, // Height 60-200 (doubled for higher flight)
        centerZ + (Math.random() - 0.5) * cloudRange
    );
    scene.add(group);
    clouds.push(group);
}

function updateClouds() {
    const birdX = birdGroup.position.x;
    const birdZ = birdGroup.position.z;
    const cloudRange = 400; // Distance at which to reposition clouds
    
    clouds.forEach(cloud => {
        const dx = cloud.position.x - birdX;
        const dz = cloud.position.z - birdZ;
        
        // If cloud is too far away, reposition it on the opposite side
        if (Math.abs(dx) > cloudRange) {
            cloud.position.x = birdX - Math.sign(dx) * (cloudRange * 0.8 + Math.random() * cloudRange * 0.4);
        }
        if (Math.abs(dz) > cloudRange) {
            cloud.position.z = birdZ - Math.sign(dz) * (cloudRange * 0.8 + Math.random() * cloudRange * 0.4);
        }
    });
}

// --- Game Logic ---
// Reusable star geometry and material for performance
let starGeometry = null;
let starMaterial = null;

function createStars() {
    // Clear existing stars
    stars.forEach(star => scene.remove(star));
    stars = [];
    
    // Create stars based on level (always create enough, but only need to collect level amount)
    const starsToCreate = Math.max(STAR_COUNT, currentLevel * 10);
    
    // Reuse geometry and material for better performance
    if (!starGeometry) {
        starGeometry = new THREE.OctahedronGeometry(5, 0);
        starMaterial = new THREE.MeshStandardMaterial({ color: 0xFFFF00, emissive: 0xFFFF00, emissiveIntensity: 0.5 });
    }

    for (let i = 0; i < starsToCreate; i++) {
        const star = new THREE.Mesh(starGeometry, starMaterial);
        // Vary star heights: min 5, max 80, with more variety
        const minHeight = 5;
        const maxHeight = 160; // Doubled for higher flight
        const height = minHeight + Math.random() * (maxHeight - minHeight);
        star.position.set(
            (Math.random() - 0.5) * WORLD_SIZE,
            height, // Height 5-80 with variety
            (Math.random() - 0.5) * WORLD_SIZE
        );
        star.rotation.x = Math.random() * Math.PI;
        star.rotation.y = Math.random() * Math.PI;
        scene.add(star);
        stars.push(star);
    }
}

function createEagles() {
    // Clear existing eagles
    eagles.forEach(e => scene.remove(e.mesh));
    eagles = [];
    
    const eagleCount = currentLevel * 2; // Double the number of eagles
    for (let i = 0; i < eagleCount; i++) {
        const eagleGroup = new THREE.Group();
        
        // Scale factor - eagle is 1.5x bigger and 1.3x longer than the yellow bird
        const scale = 1.5;
        const lengthScale = 1.3;

        // Body - box like the yellow bird but bigger and longer
        const bodyGeo = new THREE.BoxGeometry(1.2 * scale, 1 * scale, 1.3 * scale * lengthScale);
        const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 }); // Brown
        const body = new THREE.Mesh(bodyGeo, bodyMat);
        body.castShadow = true;
        eagleGroup.add(body);

        // Beak - orange like the yellow bird
        const beakGeo = new THREE.BoxGeometry(0.5 * scale, 0.4 * scale, 0.5 * scale);
        const beakMat = new THREE.MeshStandardMaterial({ color: 0xFFA500 }); // Orange
        const beak = new THREE.Mesh(beakGeo, beakMat);
        beak.position.set(0, 0, 0.9 * scale * lengthScale); // Front
        beak.castShadow = true;
        eagleGroup.add(beak);

        // Wings (with animation) - brown, bigger
        const wingGeo = new THREE.BoxGeometry(1.8 * scale, 0.25 * scale, 0.8 * scale);
        const wingMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 }); // Brown
        const leftWing = new THREE.Mesh(wingGeo, wingMat);
        leftWing.position.set(-1.2 * scale, 0, 0);
        eagleGroup.add(leftWing);
        
        const rightWing = new THREE.Mesh(wingGeo, wingMat);
        rightWing.position.set(1.2 * scale, 0, 0);
        eagleGroup.add(rightWing);

        // Eyes - black
        const eyeGeo = new THREE.BoxGeometry(0.15 * scale, 0.15 * scale, 0.15 * scale);
        const eyeMat = new THREE.MeshStandardMaterial({ color: 0x000000 });
        const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
        leftEye.position.set(-0.35 * scale, 0.25 * scale, 0.65 * scale * lengthScale);
        eagleGroup.add(leftEye);
        const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
        rightEye.position.set(0.35 * scale, 0.25 * scale, 0.65 * scale * lengthScale);
        eagleGroup.add(rightEye);

        // Tail feathers - brown, bigger
        const tailMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 }); // Brown
        
        // Center tail feather
        const tailGeo1 = new THREE.BoxGeometry(0.4 * scale, 0.2 * scale, 1.8 * scale);
        const tailCenter = new THREE.Mesh(tailGeo1, tailMat);
        tailCenter.position.set(0, 0, -1.4 * scale * lengthScale);
        tailCenter.castShadow = true;
        eagleGroup.add(tailCenter);
        
        // Left tail feather
        const tailGeo2 = new THREE.BoxGeometry(0.35 * scale, 0.15 * scale, 1.4 * scale);
        const tailLeft = new THREE.Mesh(tailGeo2, tailMat);
        tailLeft.position.set(-0.45 * scale, 0, -1.3 * scale * lengthScale);
        tailLeft.rotation.y = 0.25;
        tailLeft.castShadow = true;
        eagleGroup.add(tailLeft);
        
        // Right tail feather
        const tailRight = new THREE.Mesh(tailGeo2, tailMat);
        tailRight.position.set(0.45 * scale, 0, -1.3 * scale * lengthScale);
        tailRight.rotation.y = -0.25;
        tailRight.castShadow = true;
        eagleGroup.add(tailRight);

        eagleGroup.position.set(
            (Math.random() - 0.5) * WORLD_SIZE,
            Math.random() * 160 + 20, // Height 20-180 (doubled for higher flight)
            (Math.random() - 0.5) * WORLD_SIZE
        );

        scene.add(eagleGroup);
        eagles.push({ 
            mesh: eagleGroup, 
            speed: Math.random() * 0.2 + 0.1,
            leftWing: leftWing,
            rightWing: rightWing,
            wingFlapTime: Math.random() * Math.PI * 2 // Random phase for variety
        });
    }
}

function updateEagles() {
    if (isGameOver) return;

    eagles.forEach(eagle => {
        // Move towards bird
        const direction = new THREE.Vector3().subVectors(birdGroup.position, eagle.mesh.position).normalize();
        eagle.mesh.position.addScaledVector(direction, eagle.speed);
        eagle.mesh.lookAt(birdGroup.position);

        // Wing flapping animation
        eagle.wingFlapTime += 0.3;
        const flapAngle = Math.sin(eagle.wingFlapTime) * 0.5; // Flap angle
        if (eagle.leftWing) {
            eagle.leftWing.rotation.z = flapAngle;
        }
        if (eagle.rightWing) {
            eagle.rightWing.rotation.z = -flapAngle; // Opposite direction
        }

        // Collision with bird
        if (eagle.mesh.position.distanceTo(birdGroup.position) < 2) {
            gameOver();
        }
    });
}

function checkCollisions() {
    if (isGameOver) return;

    // Stars
    for (let i = stars.length - 1; i >= 0; i--) {
        const star = stars[i];
        star.rotation.y += 0.02; // Spin

        if (star.position.distanceTo(birdGroup.position) < 8) {
            scene.remove(star);
            stars.splice(i, 1);
            starsCollected++;
            score++;
            playStarSound();
            updateUI();
        }
    }
    
    // Check if bird is at a nest to deliver stars
    if (starsCollected >= currentLevel && !starsDelivered) {
        // Check all nests (including home nest and house nests)
        const allNests = nests; // Only house nests, no home nest
        for (const nest of allNests) {
            const dx = birdGroup.position.x - nest.x;
            const dy = birdGroup.position.y - nest.y;
            const dz = birdGroup.position.z - nest.z;
            const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
            
            if (distance < nest.radius + 3) {
                starsDelivered = true;
                completedNestPosition = { x: nest.x, y: nest.y + 1, z: nest.z }; // Store nest position (slightly above nest)
                levelComplete();
                break;
            }
        }
    }
    
    // Houses - check collision with bird
    const birdX = birdGroup.position.x;
    const birdY = birdGroup.position.y;
    const birdZ = birdGroup.position.z;
    const birdRadius = 1; // Bird collision radius
    const maxCollisionDistance = 50; // Only check houses within this distance
    
    for (const house of houses) {
        // Quick distance check to skip far houses
        const dx = birdX - house.x;
        const dz = birdZ - house.z;
        const distXZ = Math.sqrt(dx * dx + dz * dz);
        if (distXZ > maxCollisionDistance) continue;
        
        const halfWidth = house.width / 2 + birdRadius;
        const halfDepth = house.depth / 2 + birdRadius;
        const houseTop = house.height + birdRadius;
        
        // Check if bird is inside house bounding box
        if (birdX > house.x - halfWidth && birdX < house.x + halfWidth &&
            birdZ > house.z - halfDepth && birdZ < house.z + halfDepth &&
            birdY < houseTop && birdY > 0) {
            
            // Push bird out of house
            const dx = birdX - house.x;
            const dz = birdZ - house.z;
            
            // Find the closest edge to push out from
            const overlapX = halfWidth - Math.abs(dx);
            const overlapZ = halfDepth - Math.abs(dz);
            const overlapY = houseTop - birdY;
            
            if (overlapY < overlapX && overlapY < overlapZ) {
                // Push up
                birdGroup.position.y = houseTop;
                birdVelocity.y = 0;
            } else if (overlapX < overlapZ) {
                // Push out on X axis
                birdGroup.position.x = house.x + (dx > 0 ? halfWidth : -halfWidth);
                birdSpeed *= 0.5; // Slow down on collision
            } else {
                // Push out on Z axis
                birdGroup.position.z = house.z + (dz > 0 ? halfDepth : -halfDepth);
                birdSpeed *= 0.5; // Slow down on collision
            }
        }
    }
    
    // Trees - check collision with bird (push out)
    const maxTreeDistance = 30; // Only check trees within this distance
    for (const tree of trees) {
        if (!tree.radius) continue; // Skip old tree format
        
        const dx = birdX - tree.x;
        const dz = birdZ - tree.z;
        const distXZ = Math.sqrt(dx * dx + dz * dz);
        
        // Quick distance check to skip far trees
        if (distXZ > maxTreeDistance) continue;
        
        const treeRadius = tree.radius + birdRadius;
        
        // Check if bird is within tree trunk/foliage radius and below tree height
        if (distXZ < treeRadius && birdY < tree.height && birdY > 0) {
            // Push bird out of tree
            if (distXZ > 0.1) {
                const pushX = (dx / distXZ) * treeRadius;
                const pushZ = (dz / distXZ) * treeRadius;
                birdGroup.position.x = tree.x + pushX;
                birdGroup.position.z = tree.z + pushZ;
                birdSpeed *= 0.5; // Slow down on collision
            }
        }
    }
    
    // Cars - check collision with bird (death on contact)
    const carCollisionRadius = 4.5; // Car collision radius (bigger cars)
    const maxCarDistance = 20; // Only check cars within this distance
    for (const car of cars) {
        // Quick distance check to skip far cars
        const carX = car.mesh.position.x;
        const carY = car.mesh.position.y + 1.5; // Car center height
        const carZ = car.mesh.position.z;
        
        const dx = birdX - carX;
        const dz = birdZ - carZ;
        const distXZ = Math.sqrt(dx * dx + dz * dz);
        if (distXZ > maxCarDistance) continue;
        
        const dy = birdY - carY;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        
        if (distance < carCollisionRadius) {
            gameOver();
            return;
        }
    }
    
    // Windmills - check collision with bird (death on contact)
    const maxWindmillDistance = 40; // Only check windmills within this distance
    for (const wm of windmills) {
        // Quick distance check to skip far windmills
        const dx = birdX - wm.x;
        const dz = birdZ - wm.z;
        const distXZ = Math.sqrt(dx * dx + dz * dz);
        if (distXZ > maxWindmillDistance) continue;
        // Check tower collision (cylinder) - reduced radius to match actual size
        const towerRadius = 2.5; // Reduced from 4 to match actual tower radius (1.5-3)
        const dxTower = birdX - wm.x;
        const dzTower = birdZ - wm.z;
        const distToTower = Math.sqrt(dxTower * dxTower + dzTower * dzTower);
        
        if (distToTower < towerRadius && birdY < wm.height && birdY > 0) {
            gameOver();
            return;
        }
        
        // Check blade collision - only check actual blade positions, not the entire rotation circle
        const hubX = wm.x + 7; // Hub is offset from tower
        const hubY = wm.height;
        const hubZ = wm.z;
        
        // Get current blade rotation angle
        const bladeRotation = wm.blades.rotation.x;
        
        // Check collision with each of the 3 blades
        const numBlades = 3;
        const bladeLength = wm.bladeLength;
        const bladeWidth = 3; // Blade width perpendicular to length
        const bladeThickness = 1; // Blade thickness in X direction
        const birdRadius = 1; // Bird collision radius
        
        for (let i = 0; i < numBlades; i++) {
            // Calculate blade's base rotation (120 degrees apart around X axis)
            const baseAngle = (i * Math.PI * 2) / numBlades;
            // Current angle including rotation
            const currentAngle = baseAngle + bladeRotation;
            
            // Blade extends from hub outward in Y-Z plane
            // Calculate blade direction vector (unit vector in Y-Z plane)
            const bladeDirY = Math.cos(currentAngle);
            const bladeDirZ = Math.sin(currentAngle);
            
            // Bird position relative to hub
            const dx = birdX - hubX;
            const dy = birdY - hubY;
            const dz = birdZ - hubZ;
            
            // Project bird position onto blade direction (distance along blade)
            const alongBlade = dy * bladeDirY + dz * bladeDirZ;
            
            // Only check if bird is somewhere along the blade's length
            if (alongBlade < 0 || alongBlade > bladeLength) continue;
            
            // Distance from bird to blade centerline (perpendicular distance in Y-Z plane)
            const perpDistSq = (dy - alongBlade * bladeDirY) ** 2 + (dz - alongBlade * bladeDirZ) ** 2;
            const perpDist = Math.sqrt(perpDistSq);
            
            // Check if bird is within blade's width and thickness
            if (perpDist < (bladeWidth / 2 + birdRadius) && 
                Math.abs(dx) < (bladeThickness / 2 + birdRadius)) {
                gameOver();
                return;
            }
        }
    }
    
    // Planes - check collision with bird (death on contact)
    // Plane dimensions: body radius 6, wingspan 80, length ~68
    // Use a more accurate collision radius that matches the actual plane size
    const planeCollisionRadius = 18; // Reduced from 45 to match actual plane dimensions better
    const maxPlaneDistance = 50; // Only check planes within this distance
    for (const plane of planes) {
        const planeX = plane.mesh.position.x;
        const planeY = plane.mesh.position.y;
        const planeZ = plane.mesh.position.z;
        
        const dx = birdX - planeX;
        const dy = birdY - planeY;
        const dz = birdZ - planeZ;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        
        // Quick distance check to skip far planes
        if (distance > maxPlaneDistance) continue;
        
        if (distance < planeCollisionRadius) {
            gameOver();
            return;
        }
    }
}

function updateUI() {
    const scoreElement = document.getElementById('score');
    if (scoreElement) {
        if (starsCollected >= currentLevel) {
            scoreElement.innerHTML = `<span class="level-info">Level: ${currentLevel}</span><span class="stars-info">${starsCollected} / ${currentLevel} stars</span><div class="message" style="color: #00ff00;">Return to a nest!</div>`;
        } else {
            scoreElement.innerHTML = `<span class="level-info">Level: ${currentLevel}</span><span class="stars-info">${starsCollected} / ${currentLevel} stars</span>`;
        }
    }
}

function gameOver() {
    isGameOver = true;
    document.getElementById('game-over').classList.remove('hidden');
    
    // Check if score qualifies for leaderboard
    if (score > 0 && isHighScore(score)) {
        pendingScore = score;
        setTimeout(() => {
            document.getElementById('game-over').classList.add('hidden');
            displayLeaderboard(true);
        }, 1500);
    }
}

function levelComplete() {
    // Play success sound
    playLevelCompleteSound();
    
    // Start camera spin animation
    levelCompleteAnimation = true;
    levelCompleteTime = 0;
    
    // Stop bird movement and position bird in the nest
    birdVelocity.set(0, 0, 0);
    birdSpeed = 0;
    
    // Position bird in the center of the nest
    if (completedNestPosition) {
        birdGroup.position.set(completedNestPosition.x, completedNestPosition.y, completedNestPosition.z);
        birdGroup.rotation.set(0, 0, 0); // Reset rotation to look nice in nest
    }
    
    // Show level complete message at the top of the screen
    const winElement = document.getElementById('win');
    if (winElement) {
        winElement.style.top = '15%'; // Move to top of screen
        winElement.innerHTML = `<h1>LEVEL ${currentLevel} COMPLETE!</h1><p>Stars delivered!</p>`;
        winElement.classList.remove('hidden');
    }
    
    // After animation, advance to next level
    setTimeout(() => {
        levelCompleteAnimation = false;
        completedNestPosition = null; // Clear the nest position
        
        // Advance to next level
        currentLevel++;
        starsCollected = 0;
        starsDelivered = false;
        
        // Reset stars and eagles for new level
        createStars();
        createEagles();
        
        // Reset bird position to spawn point
        birdGroup.position.set(0, 20, 0);
        birdGroup.rotation.set(0, 0, 0);
        
        updateUI();
        
        if (winElement) {
            winElement.style.top = '15%'; // Same height as level complete sign
            winElement.innerHTML = `<h1>LEVEL ${currentLevel}</h1><p>Collect ${currentLevel} stars!</p>`;
            setTimeout(() => {
                winElement.classList.add('hidden');
                winElement.style.top = '15%'; // Keep at same height
            }, 1500);
        }
    }, 3000); // 3 second camera spin
}

function gameWin() {
    isGameOver = true;
    const winElement = document.getElementById('win');
    if (winElement) {
        winElement.innerHTML = `<h1>YOU WIN!</h1><p>Completed Level ${currentLevel - 1}</p><p>Press Space to Restart</p>`;
        winElement.classList.remove('hidden');
    }
}

function resetGame() {
    isGameOver = false;
    score = 0;
    currentLevel = 1;
    starsCollected = 0;
    starsDelivered = false;
    updateUI();
    document.getElementById('game-over').classList.add('hidden');
    document.getElementById('win').classList.add('hidden');

    // Reset Bird to spawn point
    birdGroup.position.set(0, 20, 0);
    birdVelocity.set(0, 0, 0);
    birdSpeed = 0;
    birdGroup.rotation.set(0, 0, 0);

    // Reset Stars
    stars.forEach(star => scene.remove(star));
    stars = [];
    createStars();

    // Reset Eagles
    eagles.forEach(e => scene.remove(e.mesh));
    eagles = [];
    createEagles();
}

// --- Input Handling ---
window.addEventListener('keydown', (e) => {
    // Initialize audio on first interaction
    initAudio();
    
    if (isGameOver && e.code === 'Space') {
        resetGame();
        return;
    }
    if (e.code === 'Space') keys.Space = true;
    if (e.code === 'ArrowUp') keys.ArrowUp = true;
    if (e.code === 'ArrowDown') keys.ArrowDown = true;
    if (e.code === 'ArrowLeft') keys.ArrowLeft = true;
    if (e.code === 'ArrowRight') keys.ArrowRight = true;
});

window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') keys.Space = false;
    if (e.code === 'ArrowUp') keys.ArrowUp = false;
    if (e.code === 'ArrowDown') keys.ArrowDown = false;
    if (e.code === 'ArrowLeft') keys.ArrowLeft = false;
    if (e.code === 'ArrowRight') keys.ArrowRight = false;
});

// --- Initialization ---
createBird();
createWorld();
createStars();
createEagles();
setupLeaderboardUI();

// --- Game Loop ---
function animate() {
    requestAnimationFrame(animate);

    if (isGameOver) return;

    // Skip physics during level complete animation (camera spin)
    if (levelCompleteAnimation) {
        // Only update camera and render during animation
        levelCompleteTime += 0.02;
        const spinRadius = 20;
        const spinHeight = 8;
        const spinAngle = levelCompleteTime * 2;
        
        const targetX = birdGroup.position.x + Math.sin(spinAngle) * spinRadius;
        const targetY = birdGroup.position.y + spinHeight;
        const targetZ = birdGroup.position.z + Math.cos(spinAngle) * spinRadius;
        
        camera.position.lerp(new THREE.Vector3(targetX, targetY, targetZ), 0.1);
        camera.lookAt(birdGroup.position);
        
        renderer.render(scene, camera);
        return;
    }

    // Physics & Controls
    if (keys.ArrowLeft) birdGroup.rotation.y += TURN_SPEED;
    if (keys.ArrowRight) birdGroup.rotation.y -= TURN_SPEED;

    // Calculate forward direction
    const direction = new THREE.Vector3(0, 0, 1);
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), birdGroup.rotation.y);

    // Flapping (Space)
    if (keys.Space) {
        birdVelocity.y += FLAP_FORCE * 0.1; // Add upward force
        birdSpeed += 0.05; // Add forward momentum
    }

    // Gravity
    birdVelocity.y -= GRAVITY * 0.1;

    // Drag / Momentum Decay
    if (birdGroup.position.y > 1.5 && !keys.Space) {
        // Check if arrow down is pressed - dive mode (stop gliding forward)
        if (keys.ArrowDown) {
            // Dive mode - fall faster, lose forward speed
            birdSpeed *= 0.95; // Quickly lose forward speed
            birdVelocity.y -= GRAVITY * 0.05; // Fall a bit faster
        } else {
            // Gliding logic: Reduced drag and much better gravity assist
            birdSpeed *= 0.998; // Less drag when gliding

            // If falling, convert much more potential energy to forward kinetic energy
            if (birdVelocity.y < 0) {
                // The faster you fall, the more forward speed you gain
                const fallSpeed = Math.abs(birdVelocity.y);
                birdSpeed += fallSpeed * 0.15; // Convert falling energy to forward speed
                // Also reduce falling speed slightly (gliding effect)
                birdVelocity.y *= 0.98;
            }
        }
    } else {
        birdSpeed *= DRAG;
    }

    birdVelocity.x *= DRAG;
    birdVelocity.z *= DRAG; // Side/Vertical drag handled separately if needed, but simple drag works

    // Clamp speed
    if (birdSpeed > MAX_SPEED) birdSpeed = MAX_SPEED;
    if (birdSpeed < 0) birdSpeed = 0;

    // Apply movement
    // Forward movement based on speed and direction
    birdGroup.position.addScaledVector(direction, birdSpeed);

    // Vertical movement
    birdGroup.position.y += birdVelocity.y;

    // Ground Collision
    if (birdGroup.position.y < 1) {
        birdGroup.position.y = 1;
        birdVelocity.y = 0;
        birdSpeed *= 0.5; // Friction on ground
    }

    // Ceiling Collision (optional)
    if (birdGroup.position.y > 200) {
        birdGroup.position.y = 200;
        birdVelocity.y = 0;
    }

    // Wing flapping animation for bird
    wingFlapTime += 0.4;
    const flapAngle = Math.sin(wingFlapTime) * 0.6; // Flap angle
    if (birdWings.left) {
        birdWings.left.rotation.z = flapAngle;
    }
    if (birdWings.right) {
        birdWings.right.rotation.z = -flapAngle; // Opposite direction
    }

    // Camera Follow
    const relativeCameraOffset = new THREE.Vector3(0, 5, -15);
    const cameraOffset = relativeCameraOffset.applyMatrix4(birdGroup.matrixWorld);

    // Smooth camera
    camera.position.lerp(cameraOffset, 0.1);
    camera.lookAt(birdGroup.position);

    checkCollisions();
    updateEagles();
    updateCars();
    updateWindmills();
    updatePlanes();
    updateClouds();
    updateChunks(); // Update infinite world chunks

    renderer.render(scene, camera);
}

animate();

// Resize handler
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});
