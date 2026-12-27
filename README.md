# WIRE THE HOUSE

3D first-person Cyprus electrical first-fix simulator built with Vite, TypeScript and Three.js.

[Play Wire the House](https://arisconstantinou.github.io/Electrical-Game/)

## Hillside

The default game starts on the construction site. Choose Finished house from the start screen or Settings for the separate renovation scene. Save each shift from Settings.

- Walk up to a low obstacle and tap **W + Space** to vault it. Jump normally with Space. A backstep or a sideways move interrupts the assisted crossing.
- Face the aluminium steps near the left wall and tap **Y** to carry them. Aim at clear floor and tap **Y** again to place them. Tap **W + Space** to climb, use a tool at height, then walk off to descend. The ladder location travels with the saved shift.
- Aim at a work point, spray line or marked box and tap **O** to send a helper. Aim there again to recall them. Use **H** to see planned routes. On touch, tap the corresponding action in the scene and use forward plus jump to climb.
- Press **Tab**, then **G**, and open **Room map**. Hover to locate a wall. A single click on a segment or its number selects it and keeps the map open. Choose **Elevation** to edit or **View wall** (V) to inspect the actual wall from anywhere. **Draft** toggles planned boxes and routes over the live view. **Esc** returns to the same page.
- Late afternoon sun shows the changes to the clay, joints, cast shadows and airborne dust most clearly. Move the Sun slider in Settings to compare daylight through the same openings.
- Press **Tab** for Work, **Shift+Q** for Crew, **Q** for Tools or **Esc** for Settings. Hold the right mouse button over the clipboard and move the mouse to look around. The speaker image on each sheet mutes or restores game audio. It shares the Sound setting and remembers your preference in this browser. The crew keeps working. Press **P** to pause or resume the shift. Press U to hide or restore the desktop controls.
- Choose **Install 4 double sockets** in Crew to send three apprentices to the first wall. The lower edge of each box sits 50 cm above the floor. Three links connect the four boxes, leaving a bent open end at each side. In Plan, choose **4 × 2G · 50 cm** to edit the row and select **From floor** or **From above** before assigning it.
- Press **3** to spray. Hold left click or **E** and trace a chase. Enable **Auto-assign spray marks** to send the next available apprentice when you release. Three separate lines can keep three apprentices working at once.
- With spray selected, cycle **N** to mark a single box, double box or DB-01. Click the wall to stamp the outline. For a flush distribution board, mark the 11 cm recess and lower chase, then choose **Install DB-01** in Crew. The crew seats the empty enclosure, levels it and fits six conduits into the bottom adapters.
- Leave room at the wall and mixer. The crew opens the recess, seats the box, mixes sand, cement and water, beds and levels the box, then cuts, bends and secures the conduit. **J** opens crew management. Save shift keeps the queue, mixer and installation progress.
- Use WASD to walk and move the mouse to look. Starting or resuming play keeps the mouse in the game on supported desktops. Press M to toggle capture, Alt to release it, or Esc to release it and open Settings. Clear Keep mouse in game in Settings to disable automatic capture.
- Press 4 for the demolition hammer. Hold left click or E to chisel. R rotates the blade and Z swaps bits. Keep the bit on one spot. Fresh clay typically takes 2–3 direct hammer blows. Lean the wide flat blade against it for 3–5 blows to pry off a connected plate. The game saves partial damage. Use the point for smaller cuts. H toggles the plan.
- Press 5 to seat a box in a recess. L connects recessed PVC between two ends of a clear chase.
- Open a vertical chase from each socket box down to the slab. Equip PVC with **L**. Press **N** once for **Floor PVC** or twice for **Crew PVC**. On touch, tap the PVC mode button. Select two fitted, level boxes. Repeat from the middle box to continue the run through another bottom entry.
- In **Crew PVC**, step clear while the apprentice cuts the stock, bends the pipe and seats it. The crew clipboard shows the order. **R** cancels the first selection or lifts the pipe in reach. Cycle back to **Wall PVC** for ordinary wall chases.
- Press J to assign planned installations to up to three apprentices. Select Me to take a job back. The game prepares apprentice impacts on background threads when available. It checks each piece of wall again at contact so simultaneous cuts stay accurate.
- The 18V tools are the hammer (4), drill (0), impact driver (V) and grinder (G). Only the large mixer has a power cord. In 3D Models, select Run tool to hear the motor and watch the working parts. When the motor stops, Release 18V slides out the battery and Fit 18V locks it back in. The pack demonstration does not simulate charge depletion.
- Press Q for the full tool case. Open 3D Models from the main menu to inspect each tool. Performance Test measures a short camera pass over the current site while the shift stays paused.
- Choose Level Editor for the current site or New Site for a single wall. Save project stores the layout under its name in this browser. Save JSON exports a file for Load Level. Saved shifts include your work and are stored separately.

The four cordless tools use original effects generated with OpenAI Sound. Each motor has its own start, running loop and brake. The player and three apprentices can work simultaneously, with each apprentice heard from their position.

The menu uses the original artwork with the Hillside engine. The shift runs during play and while reading Work, Tools, Crew, Settings or the in-game controls. Apprentices keep working when you switch tabs or minimize the window. If the browser freezes the page, the game processes the elapsed work in small steps when it wakes. The clipboard’s Pause button and the main menu suspend the simulation. The model viewer draws on demand and the performance test stops rendering when the test ends.

Use `npm ci` and `npm run dev` for the local preview on port 5365. Run `npm run test:remake` for regression checks. The Pages workflow runs `npm run build` and publishes the Hillside entry from `remake/index.html`.

## Original game reference

The earlier project remains available locally under `/Electrical-Game/original/` on the same preview. Its separate build command is `npm run build:original`. The following controls and development notes describe that version.

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:5365/Electrical-Game/`.

Web Game Studio can open the repository through `studio.webgame.json`; its runtime entrypoint is `/Electrical-Game/?studio=1`.

The first vertical slice ends at first-fix inspection. Cable pulling is intentionally out of scope until after the future plaster phase.

## Tools and wet mortar

Keys **1–8** select the internal PVC bending spring, single-action cutter, paint spray, demolition hammer, back box, spirit level, mortar trowel and water hose. The mobile tool strip scrolls horizontally.

On mobile, the left lower play area creates a floating movement joystick under your thumb. Hold the circular **USE** control on the right to operate the selected tool, and move that thumb to aim at the same time. Ordinary swipes on the unobstructed view only rotate the camera: they never start chiselling, spraying or throwing. Release USE to stop; the trowel casts on release. **STICK / DRAG** and sensitivity are directly accessible. The contextual icon rail exposes the selected tool's working controls, including hammer width, tilt, side and speed, outside Settings. See [mobile control research](docs/MOBILE_CONTROLS_RESEARCH.md) for the input contract and sources.

The hose now starts in **FLOOD**, with boosted game flow to visibly fill the room. Hold **8** + left mouse / **E**, or hold mobile **USE**, to keep adding water. The HUD reports the actual floor-water level and litres. Select **MIST** with the mobile flow icon or the Settings selector before gently wetting the **exposed internal sides and back of the chase / box recess**. The nozzle ray stops at the first real surface; water does not paint a fake front face over the hole. Watch for damp material without excess surface water.

Paint marks are optional guidance. Use **4** to excavate at any reachable location. Aim **5** at the wall and use it to trial-fit the active box group, with or without mortar. Surviving masonry limits insertion across the full casing footprint, so shallow or narrow holes leave the box visibly proud. A loose box settles onto a real ledge or falls to the floor. Aim at the placed box with **5** to retrieve and reposition it. Fresh mortar yields around the casing; cured mortar stops insertion. Approach the wall to settle at hand-working distance; aiming low lowers the body, and moving backward releases the stance. Distant and high areas still require repositioning.

The fit is a constrained rigid casing simulation with vertical settling and contact-based adhesion; free tumbling and impact deformation are not modeled. Run `npm run test:box-placement` for native desktop/mobile fitting and geometry checks.

 The hammer settings include **CHISEL SPEED** (0–800%, default 250%); **− / +** also adjust it in 25% steps. At 0%, impacts stop. The exposed steel chisel is **40 cm long**, with a **5 cm flat blade by default**. **BLADE WIDTH** adjusts the flat chisel from **1 to 5 cm** in 0.5 cm steps; **comma / period** decrease/increase it while holding the hammer. Wider blades contact a broader strip, produce larger connected chips and stop on the edges of narrow holes. The pointed bit retains its own tip and remembers the flat width for switching back. Tilt upward with **[** (or **HAMMER TILT** in touch settings) to shave the inner ribs under the crosshair in an existing cavity. Finishing locks to the nearby exposed backing and preserves its depth, including delayed fragment release. Straight/downward strokes resume deeper excavation. Upward strokes on an intact face can still chip the surface. Hammer impacts keep the camera steady.

Use **7** to fill any reachable gap, before or after fitting a box. Hold left mouse / **E** to advance the live swing bar; release in the green central window (42–58%). The wrist gauge shows actual swing degrees and applied strength separately from loft. Early casts have weaker adhesion and shed loose mortar; late casts split progressively more of the same scoop backward into face splashes, while the remainder travels forward. The bar stops at full strength without auto-throwing. **Up / Down** adjust loft; the gold ring predicts the current trajectory's first contact. Aim at actual support and build outward in layers. **P** presses a trowelful against nearby support. About four well-positioned 0.65 kg loads fill the tested single-gang recess; larger excavations need more. Deposits merge into one cohesive surface and keep the box interior clear. **Ctrl** lowers working height for low boxes; touch players have **CROUCH**, angle, hold/release and packing buttons. Tool changes, right click, pointer cancellation and lost focus cancel a charged cast.

Once the four sides contain stable mortar, **6** opens leveling. If moving the box or washing the fresh bed opens gaps, repack the support before continuing. Initial stability is distinct from curing. Excess hose water erodes fresh mortar and carries slurry down; pre-wetting a dry chase and washing an already filled recess have different effects.

Runoff and missed hose spray form finite puddles which spread, merge and raise the room water level. The optical surface uses the actual **Water Pro 3.5.1** package from Trials, with WebGPU and WebGL2 backends. Indoor water disables ocean foam and underwater effects. Water depth and volume are conserved by a bounded room flow grid; this is a qualitative fluid model, without swimming or structural flood damage. See [integration and build instructions](docs/ROOM_WATER_PRO.md).

Brick fissures remove material from the same 8 mm masonry volume used by collision and tool contact; there are no separate drawn crack lines. Sub-grid weaknesses remain internal until they open into resolvable fractures.

Research: [tool references](docs/TOOLS_REFERENCE_RESEARCH.md), [mortar application](docs/MORTAR_APPLICATION_RESEARCH.md), [cohesion and washout](docs/MORTAR_COHESION_RESEARCH.md), [physical fissures](docs/MASONRY_PHYSICAL_CRACKS.md). Mortar flow, adhesion and erosion parameters are qualitative game approximations, not measured predictions for a construction product.

Checks: `npm run typecheck`, `npm run build`, `npm run test:mortar`, `node tests/mortar-geometry.mjs`, `node tests/mortar-volume-regression.mjs`, `node tests/mortar-masonry-regression.mjs`, `node tests/masonry-cracks.mjs`, `node tests/room-water-field.mjs`, `node tests/room-water-smoke.mjs`, `node tests/free-work-smoke.mjs`, `npm run test:tools-visual`, `npm run test:gameplay`.

The compact hammer dial shows the live cutting-edge rotation (**R**), actual tilt and side attack. **[ / ]** adjust tilt and **J / K** adjust sideways attack within ±55°. Touch controls are in Settings. The working stance follows the rear grip and eases an unreachable requested tilt into a usable angle; **SET** shows the request when it differs. Arm lengths stay fixed, approaching enters a comfortable working distance, and walking backward releases the stance.

Every tool now uses the same continuous mouse/touch look: even a one-pixel motion moves the working direction, and reversing does not cross an eye-only dead zone. The hammer crosshair tracks its physical cutting tip. Changes of tool and release of the wall stance ease the head back instead of resetting its position in one frame. The separate render camera remains isolated from Water Pro's asynchronous passes.

Hammer SIDE is relative to the direction being aimed, with the live dial reporting the actual wall angle. The working distance follows the attainable tilt and oblique view so a visible contact can transfer a real impact. The finite arm lengths, head clearance, blade footprint and upward finishing depth protection remain active. Leaning to the right of the hammer's rear axis swaps the left hand to the main grip and the right to the support handle; returning left restores the usual grip. Holding forward in the working stance braces in place; explicit strafing still moves along the wall. Run `npm run test:tool-view` and `npm run test:tool-contact` for native controls and a75-pose physical-contact matrix.

Hold tool use (mouse/E or the mobile held-use gesture) and press **A / D** to cut continuously along the wall. While braced, lateral movement uses a cutting feed matched to the impact speed, without changing view angle or standoff. Release use for ordinary walking; step backward to leave the work stance. The torso feeds along the real chisel axis into the cavity while both arm lengths stay fixed. Broad blades release a mixture of larger connected shell flakes and fine chips, using only the actual removed masonry. Run `npm run test:continuous-chase` for the sustained oblique/contact/traversal regression.
