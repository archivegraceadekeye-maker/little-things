-- ============================================================================
-- Little Things — Supabase PostgreSQL Schema & Security Setup (Phase B, v3)
-- ============================================================================
-- DO NOT paste secrets, passwords, or personal records into this file.
--
-- What this file sets up:
--   1. Automatic `updated_at` timestamp trigger
--   2. Shared read-only `starter_habits` catalog (162 generic habits: 54 per category)
--   3. Private per-user tables (Row Level Security + least-privilege API grants;
--      anonymous users have ZERO access):
--        - profiles
--        - user_preferences (Monday default, Sunday selectable; NO hardcoded TZ;
--          week-start fields writable ONLY via secure RPC functions)
--        - user_habits
--        - weekly_plans (exact 7-day standard weeks + rare 6-day/1-day bridges;
--          strictly continuous, non-overlapping; INSERT/DELETE restricted to
--          secure RPC function; only `weekly_note` directly editable)
--        - weekly_habits (frozen snapshots; deferred trigger guarantees EXACTLY
--          one Food, one Movement & one Hydration habit per committed plan;
--          only `outcome` and `review_note` directly editable)
--        - daily_check_ins (date & category validated; no row = unrecorded)
--        - daily_reflections (single optional free-text journal note per date)
--   4. Secure, race-safe RPC functions (fixed empty search_path, auth.uid()
--      ownership checks, ZERO access for anon):
--        - request_week_start_change(target_day)
--        - cancel_week_start_change()
--        - create_weekly_plan_with_habits(...)
--        - replace_weekly_habit(...)
--   5. Hardened first-sign-in trigger `handle_new_user()`
--
-- Repeatability note:
--   Safe to re-run on an existing database. Tables use IF NOT EXISTS, starter
--   habits use ON CONFLICT DO UPDATE (refreshing only the generic template),
--   and existing personal records, custom habits, plans, check-ins, and
--   reflections are never deleted or overwritten.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. AUTOMATIC updated_at HELPER
-- ============================================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ============================================================================
-- 2. SHARED READ-ONLY STARTER HABITS CATALOG (162 generic habits: 54 each)
-- ============================================================================
create table if not exists public.starter_habits (
  id text primary key,
  category text not null check (category in ('food', 'movement', 'hydration')),
  title text not null,
  tip text not null default '',
  effort text not null check (effort in ('Tiny', 'Gentle', 'Steady')),
  tags text[] not null default '{}',
  sort_order integer not null default 0
);

alter table public.starter_habits enable row level security;

drop policy if exists "Authenticated users can read starter habits" on public.starter_habits;
create policy "Authenticated users can read starter habits"
  on public.starter_habits
  for select
  to authenticated
  using (true);

revoke all on table public.starter_habits from public, anon, authenticated;
grant select on table public.starter_habits to authenticated;

insert into public.starter_habits (id, category, title, tip, effort, tags, sort_order)
values
  -- Food & Nutrition (54)
  ('food-1',  'food', 'Add one colourful fruit or vegetable to lunch',            'Sliced pear, cherry tomatoes, or a handful of berries all count.', 'Tiny',   array['lunch', 'easy'],                   1),
  ('food-2',  'food', 'Enjoy breakfast sitting down without scrolling',           'Set your phone across the room for ten quiet minutes while you eat.', 'Gentle', array['morning', 'mindful', 'at home'], 2),
  ('food-3',  'food', 'Include a source of protein with breakfast',               'Eggs, Greek yoghurt, peanut butter, or a sprinkle of seeds.',    'Gentle', array['morning', 'at home'],               3),
  ('food-4',  'food', 'Try one comforting herbal tea or warm drink',              'Chamomile, peppermint, or ginger makes a calm afternoon pause.', 'Tiny',   array['afternoon', 'comfort', 'at home'],  4),
  ('food-5',  'food', 'Pause for three calm breaths before dinner',               'A simple shift from a busy day into a slower evening meal.',     'Tiny',   array['evening', 'mindful'],               5),
  ('food-6',  'food', 'Add a handful of leafy greens to one meal',                'Tuck spinach into an omelette, soup, pasta, or sandwich.',       'Tiny',   array['easy', 'at home'],                  6),
  ('food-7',  'food', 'Prepare one easy afternoon snack ahead of time',           'Apple slices with nuts, cheese and crackers, or cut carrots.',   'Gentle', array['afternoon', 'busy days'],           7),
  ('food-8',  'food', 'Eat one meal today slowly and mindfully',                  'Notice colours, warmth, and flavours—no rush to finish.',        'Gentle', array['mindful', 'calm'],                  8),
  ('food-9',  'food', 'Sprinkle seeds or nuts over one dish',                     'Pumpkin seeds, walnuts, or flax add quiet nourishment.',         'Tiny',   array['easy', 'at home'],                  9),
  ('food-10', 'food', 'Serve lunch on a real plate with a napkin',                'Even leftovers feel kinder when given a proper place at the table.', 'Tiny', array['lunch', 'mindful', 'at home'],   10),
  ('food-11', 'food', 'Include a warm, nourishing soup or broth once',            'Cozy and simple, especially on cooler or slower days.',          'Steady', array['comfort', 'at home'],              11),
  ('food-12', 'food', 'Swap one hurried snack for something seated',              'Sit down for three quiet minutes rather than eating on the move.', 'Tiny', array['mindful', 'busy days'],            12),
  ('food-13', 'food', 'Pack a piece of fresh fruit before leaving home',          'An apple, clementine, or banana waits happily in your bag.',     'Tiny',   array['outside', 'busy days'],            13),
  ('food-14', 'food', 'Add a spoonful of fermented food to one meal',             'Live yoghurt, kimchi, kefir, or sauerkraut bring gentle variety.', 'Tiny', array['easy', 'at home'],                 14),
  ('food-15', 'food', 'Try one seasonal fruit or vegetable this week',            'Pick whatever looks brightest and freshest at the market.',      'Gentle', array['seasonal', 'mindful'],             15),
  ('food-16', 'food', 'Keep sliced veg ready at eye level in the fridge',         'Bell pepper strips or cucumber rounds make snacking easy.',      'Gentle', array['at home', 'easy'],                 16),
  ('food-17', 'food', 'Roast a small tray of mixed vegetables for dinners',       'Toss carrots, broccoli, or squash with olive oil and salt.',     'Steady', array['evening', 'at home', 'seasonal'],  17),
  ('food-18', 'food', 'Add beans or lentils to one familiar meal',                'Chickpeas in salad or lentils in sauce stretch meals nourishingly.', 'Gentle', array['lunch', 'evening'],              18),
  ('food-19', 'food', 'Choose a whole-grain toast, wrap, or oat option once',     'Oats, seeded bread, or brown rice give steady, gentle energy.',  'Tiny',   array['morning', 'easy'],                 19),
  ('food-20', 'food', 'Season a dish with a fresh herb instead of rushing',       'Basil, parsley, coriander, or thyme brighten simple food.',      'Tiny',   array['evening', 'mindful'],              20),
  ('food-21', 'food', 'Pair raw fruit with a handful of nuts or cheese',          'Adding fat or protein makes a snack feel extra satisfying.',     'Tiny',   array['afternoon', 'easy'],               21),
  ('food-22', 'food', 'Enjoy a warm bowl of oats or porridge in the morning',     'Top with cinnamon, berries, or a spoon of almond butter.',       'Gentle', array['morning', 'comfort', 'seasonal'],  22),
  ('food-23', 'food', 'Put down your fork halfway through a meal to pause',       'One soft breath lets you notice how the food tastes and feels.', 'Tiny',   array['mindful', 'calm'],                 23),
  ('food-24', 'food', 'Include a bright citrus wedge with a savoury meal',        'A squeeze of lemon over fish, soup, or greens wakes up flavour.', 'Tiny', array['easy', 'evening'],                 24),
  ('food-25', 'food', 'Make a simple side salad to sit beside dinner',            'Just leaves, tomato, olive oil, and vinegar takes two minutes.', 'Gentle', array['evening', 'at home'],              25),
  ('food-26', 'food', 'Have a savoury snack ready for mid-afternoon dips',        'Hummus with oatcakes or a boiled egg keeps energy steady.',      'Tiny',   array['afternoon', 'busy days'],          26),
  ('food-27', 'food', 'Stir frozen berries into yoghurt or morning oats',         'Frozen fruit keeps effortlessly all year with zero waste.',      'Tiny',   array['morning', 'easy'],                 27),
  ('food-28', 'food', 'Try one new spice in your cooking today',                  'Smoked paprika, cumin, turmeric, or cardamom add warm aroma.',   'Tiny',   array['evening', 'at home'],              28),
  ('food-29', 'food', 'Wash and dry one salad herb so it is ready to grab',       'Fresh greens ready in a jar actually get enjoyed all week.',     'Gentle', array['at home', 'prep'],                 29),
  ('food-30', 'food', 'Include an extra spoon of olive oil or avocado once',      'Rich, nourishing fats help meals taste round and satisfying.',   'Tiny',   array['easy', 'lunch'],                   30),
  ('food-31', 'food', 'Choose one homemade meal with five simple ingredients',    'Toast with egg and tomato or pasta with garlic and greens.',     'Steady', array['at home', 'calm'],                 31),
  ('food-32', 'food', 'Finish dinner and tidy the table with calm music',         'Makes the close of eating feel unhurried and cared for.',        'Gentle', array['evening', 'calm', 'at home'],      32),
  ('food-33', 'food', 'Have breakfast within two hours of waking up',             'Something small like toast and nut butter still counts.',        'Gentle', array['morning', 'steady'],               33),
  ('food-34', 'food', 'Add grated carrot or courgette into a sauce or wrap',      'An easy way to tuck extra veg into comforting favourites.',      'Gentle', array['evening', 'at home'],              34),
  ('food-35', 'food', 'Keep a small jar of mixed nuts in your kitchen',           'Almonds, cashews, or pistachios make a quick nourishing bite.',  'Tiny',   array['easy', 'busy days'],               35),
  ('food-36', 'food', 'Enjoy one quiet bite of dessert without distractions',     'Savour something sweet slowly and fully with zero guilt.',       'Tiny',   array['evening', 'mindful', 'comfort'],   36),
  ('food-37', 'food', 'Cook a double portion of grains for tomorrow''s lunch',    'Quinoa, barley, or rice saves effort on busier days.',           'Steady', array['prep', 'at home'],                 37),
  ('food-38', 'food', 'Add sliced avocado or tomato to morning toast',            'A bright, simple upgrade that takes less than a minute.',        'Tiny',   array['morning', 'easy'],                 38),
  ('food-39', 'food', 'Check in softly with your hunger before opening the fridge','Ask whether you want something warm, crisp, sweet, or filling.', 'Tiny',  array['mindful', 'at home'],              39),
  ('food-40', 'food', 'Make a quick tray of chopped fruit for the week',          'Pineapple, melon, or grapes feel like a gift on busy mornings.', 'Gentle', array['prep', 'at home'],                 40),
  ('food-41', 'food', 'Enjoy one colourful rainbow bowl or picnic plate',         'Combine three textures: crisp, creamy, and warm or savoury.',    'Steady', array['lunch', 'mindful'],                41),
  ('food-42', 'food', 'Add a pinch of cinnamon to oats, fruit, or warm milk',     'Naturally fragrant and cozy across cooler months.',              'Tiny',   array['morning', 'comfort', 'seasonal'],  42),
  ('food-43', 'food', 'Keep one tin of tuna, beans, or soup for busy nights',     'A calm backup plan beats scrambling when you are tired.',        'Tiny',   array['busy days', 'prep'],               43),
  ('food-44', 'food', 'Notice three aromas before taking your first bite',        'A tiny sensory pause brings you gently into the present.',       'Tiny',   array['mindful', 'calm'],                 44),
  ('food-45', 'food', 'Blend a simple fruit and yoghurt smoothie once',           'Banana, berries, milk, and oats make an effortless breakfast.',  'Gentle', array['morning', 'seasonal'],             45),
  ('food-46', 'food', 'Set the dining table for dinner with a small candle',      'Even simple leftovers feel restful in soft evening light.',      'Tiny',   array['evening', 'calm', 'at home'],      46),
  ('food-47', 'food', 'Try a meat-free dinner once during the week',              'Mushroom risotto, veggie curry, or lentil pasta all shine.',     'Steady', array['evening', 'at home'],              47),
  ('food-48', 'food', 'Include one omega-rich food like salmon, chia, or walnuts','A tablespoon of chia or flax stirred into yoghurt works easily.', 'Gentle', array['easy', 'at home'],                48),
  ('food-49', 'food', 'Choose dark chocolate or fruit as a calm evening treat',   'Savour a square or two slowly beside a warm cup of tea.',        'Tiny',   array['evening', 'comfort'],              49),
  ('food-50', 'food', 'Swap white pasta or rice for half whole-grain once',       'A gentle mix keeps texture familiar while adding fibre.',        'Gentle', array['evening', 'easy'],                 50),
  ('food-51', 'food', 'Prepare tomorrow''s breakfast cup or oats before bed',     'Overnight oats or laid-out bowls make mornings feel softer.',    'Gentle', array['evening', 'prep'],                 51),
  ('food-52', 'food', 'Eat one meal today outdoors or beside a bright window',    'Fresh air or daylight makes lunch feel like a real break.',      'Tiny',   array['lunch', 'outside', 'mindful'],     52),
  ('food-53', 'food', 'Give one vegetable a crisp, bright garnish',               'Toasted sesame seeds, dill, or flaky salt make it inviting.',    'Tiny',   array['evening', 'easy'],                 53),
  ('food-54', 'food', 'Write down one easy meal you truly enjoyed today',         'Builds a warm personal go-to list for tired weeks ahead.',       'Tiny',   array['mindful', 'at home'],              54),

  -- Movement (54)
  ('move-1',  'movement', 'Take a gentle 10-minute walk after lunch',             'Around the block or to the end of the street counts completely.', 'Gentle', array['outside', 'afternoon'],           55),
  ('move-2',  'movement', 'Stretch neck and shoulders while the kettle boils',    'Slow shoulder rolls and a soft side stretch for each ear.',       'Tiny',   array['at home', 'morning', 'easy'],     56),
  ('move-3',  'movement', 'Step outside for five minutes of daylight',            'Let fresh air and natural light greet your eyes and shoulders.',  'Tiny',   array['outside', 'morning', 'busy days'],57),
  ('move-4',  'movement', 'Put on one favourite song and move freely',            'Sway, stretch, or tidy to music for three joyful minutes.',       'Tiny',   array['at home', 'mood'],                58),
  ('move-5',  'movement', 'Do five minutes of slow morning stretches',            'Reach tall, loosen your back, and wake up gently before screens.', 'Gentle', array['at home', 'morning'],            59),
  ('move-6',  'movement', 'Take a 3-minute stroll away from the screen',          'Walk to another room, look out a window, and let your gaze soften.', 'Tiny', array['at home', 'busy days'],            60),
  ('move-7',  'movement', 'Unroll a mat for ten minutes of floor stretches',      'Child''s pose, gentle twists, and legs up the wall feel wonderful.', 'Steady', array['at home', 'evening', 'calm'],  61),
  ('move-8',  'movement', 'Roll ankles and wrists once in the afternoon',         'Ten slow circles each way to unwind tension quietly.',            'Tiny',   array['at home', 'afternoon', 'easy'],   62),
  ('move-9',  'movement', 'Walk slowly for five minutes around the garden',       'Notice the temperature, sky, and quiet sounds nearby.',           'Tiny',   array['outside', 'mindful'],             63),
  ('move-10', 'movement', 'Do gentle calf raises while brushing your teeth',      'Slowly rise onto your toes and lower down with steady breath.',   'Tiny',   array['at home', 'morning', 'evening'],  64),
  ('move-11', 'movement', 'Take a calm evening wander before dusk',               'Unwind from the day with easy steps and no distance goal.',       'Steady', array['outside', 'evening'],             65),
  ('move-12', 'movement', 'Stand up and stretch gently after each meal',          'Reach your arms wide and take a slow breath into your ribs.',     'Tiny',   array['at home', 'easy'],                66),
  ('move-13', 'movement', 'Rest your legs up against the wall for five minutes',  'A deeply restful evening reset after standing or sitting long.',  'Tiny',   array['at home', 'evening', 'calm'],     67),
  ('move-14', 'movement', 'Do five slow cat-cow stretches on hands and knees',    'Move softly with your breath to ease stiffness in your spine.',   'Tiny',   array['at home', 'morning', 'calm'],     68),
  ('move-15', 'movement', 'Take the stairs slowly once instead of the lift',      'One unhurried flight counts—no need to hurry or push.',           'Tiny',   array['outside', 'busy days'],           69),
  ('move-16', 'movement', 'Walk to collect a morning errand on foot if nearby',   'Turn a quick trip for bread or post into fresh air.',             'Steady', array['outside', 'morning'],             70),
  ('move-17', 'movement', 'Open your chest with a gentle doorway stretch',        'Rest forearms on a doorframe and lean forward softly for 20 seconds.', 'Tiny', array['at home', 'easy'],               71),
  ('move-18', 'movement', 'Do ten slow sit-to-stands from a sturdy chair',        'Rise smoothly and sit back down with calm control.',              'Gentle', array['at home', 'morning'],             72),
  ('move-19', 'movement', 'March gently in place for one minute during ads',      'A light burst of warmth when stuck indoors on cold days.',        'Tiny',   array['at home', 'seasonal', 'easy'],    73),
  ('move-20', 'movement', 'Practice standing on one foot while waiting safely',   'Hold near a counter for balance—ten quiet seconds each side.',    'Tiny',   array['at home', 'easy'],                74),
  ('move-21', 'movement', 'Stretch hips with a seated figure-four pose',          'Cross one ankle over your knee and breathe slowly for 30 seconds.', 'Tiny',  array['at home', 'afternoon'],           75),
  ('move-22', 'movement', 'Park a little farther away and stroll the extra minute','An easy way to weave gentle steps into normal errands.',         'Tiny',   array['outside', 'busy days'],           76),
  ('move-23', 'movement', 'Take a slow five-minute stretch break mid-afternoon',  'Loosen your jaw, drop your shoulders, and lengthen your back.',   'Gentle', array['at home', 'afternoon'],           77),
  ('move-24', 'movement', 'Do five gentle wall push-ups while dinner simmers',    'A steady, joint-friendly movement right in your kitchen.',        'Tiny',   array['at home', 'evening'],             78),
  ('move-25', 'movement', 'Follow one short 10-minute gentle yoga video',         'Choose a slow, restorative class made for easy unwinding.',       'Steady', array['at home', 'calm'],                79),
  ('move-26', 'movement', 'Walk around the house while on a phone call',          'Easy pacing adds gentle movement without extra time.',            'Tiny',   array['at home', 'busy days'],           80),
  ('move-27', 'movement', 'Give your hands and fingers a gentle stretch',         'Spread fingers wide, make soft fists, and massage your palms.',   'Tiny',   array['at home', 'easy', 'calm'],        81),
  ('move-28', 'movement', 'Take a 15-minute weekend walk somewhere green',        'A park, trail, or leafy street gives space to breathe deeply.',   'Steady', array['outside', 'mindful', 'seasonal'], 82),
  ('move-29', 'movement', 'Do a gentle seated spinal twist left and right',       'Sit tall on a chair and rotate softly with each exhale.',         'Tiny',   array['at home', 'easy'],                83),
  ('move-30', 'movement', 'Sweep, tidy, or water plants mindfully for five mins', 'Everyday care counts as gentle, purposeful movement.',            'Tiny',   array['at home', 'busy days'],           84),
  ('move-31', 'movement', 'Shake out arms and legs loosely for thirty seconds',   'A simple, playful way to release built-up daytime tension.',      'Tiny',   array['at home', 'mood'],                85),
  ('move-32', 'movement', 'Step onto the porch and stretch tall at noon',         'Reset your posture and catch a glimpse of midday sky.',           'Tiny',   array['outside', 'afternoon'],           86),
  ('move-33', 'movement', 'Lie flat on the floor for two minutes to decompress',  'Bend your knees and let your lower back settle heavily downward.', 'Tiny',  array['at home', 'evening', 'calm'],     87),
  ('move-34', 'movement', 'Roll your upper back gently against a cushion or mat', 'Open tight shoulders after reading or computer work.',            'Gentle', array['at home', 'evening'],             88),
  ('move-35', 'movement', 'Walk barefoot across soft rug or grass for a minute',  'Notice the ground beneath your arches and spread your toes.',     'Tiny',   array['mindful', 'at home'],             89),
  ('move-36', 'movement', 'Do gentle side bends with one arm reaching overhead',  'Three calm breaths each side to open your waist and ribs.',       'Tiny',   array['at home', 'morning', 'easy'],     90),
  ('move-37', 'movement', 'Take a cozy brisk walk wrapped up on a chilly day',    'Even ten minutes outside boosts warmth and lifts the mood.',      'Gentle', array['outside', 'seasonal'],            91),
  ('move-38', 'movement', 'Stand up to fold laundry or prep dinner comfortably',  'Shift weight gently from foot to foot and unclench your knees.',  'Tiny',   array['at home', 'easy'],                92),
  ('move-39', 'movement', 'Do ten slow arm circles forward and ten backward',     'Smooth, spacious circles awaken shoulders without strain.',       'Tiny',   array['at home', 'morning'],             93),
  ('move-40', 'movement', 'Try five minutes of gentle tai chi or slow swaying',   'Soft flowing balance movements that calm body and mind.',         'Gentle', array['at home', 'calm'],                94),
  ('move-41', 'movement', 'Stretch hamstrings gently using a strap or towel',     'Keep a soft knee and pause where it feels mildly open.',          'Gentle', array['at home', 'evening'],             95),
  ('move-42', 'movement', 'Take one curious photo walk noting small details',     'Look for shadows, leaves, or colours on a 10-minute stroll.',     'Gentle', array['outside', 'mindful', 'mood'],     96),
  ('move-43', 'movement', 'Release your jaw and roll your chin slowly side-to-side','Tiny, soothing relief for screen-heavy or focused days.',       'Tiny',   array['at home', 'calm', 'busy days'],   97),
  ('move-44', 'movement', 'Do five gentle glute bridges on the bed or mat',       'Lift slowly, pause for a breath, and lower softly back down.',    'Tiny',   array['at home', 'morning'],             98),
  ('move-45', 'movement', 'Visit a local museum, market, or shop on foot',        'Leisurely browsing turns a pleasant outing into natural steps.',  'Steady', array['outside', 'mood'],                99),
  ('move-46', 'movement', 'Pause once an hour to stand tall and roll shoulders',  'Three easy reminders during long desk or craft sessions.',        'Gentle', array['at home', 'busy days'],          100),
  ('move-47', 'movement', 'Do a quiet 5-minute bedtime stretch before lights out','Soft neck tilts and hugging knees in signal rest is coming.',     'Gentle', array['at home', 'evening', 'calm'],    101),
  ('move-48', 'movement', 'Walk one block with no headphones or podcasts',        'Let your mind wander alongside real-world sounds.',               'Gentle', array['outside', 'mindful'],            102),
  ('move-49', 'movement', 'Try gentle knee-to-chest hugs lying down each morning','Ease lower-back tightness slowly before getting out of bed.',     'Tiny',   array['at home', 'morning', 'easy'],    103),
  ('move-50', 'movement', 'Spend ten minutes gardening, weeding, or potting',     'Digging, bending, and watering feel grounding and physical.',     'Steady', array['outside', 'seasonal'],           104),
  ('move-51', 'movement', 'Do slow heel-to-toe walking across a hallway once',    'Focus on balance and soft posture for one calm minute.',          'Tiny',   array['at home', 'mindful'],            105),
  ('move-52', 'movement', 'Put down groceries in two lighter trips on purpose',   'A gentler pace with bonus steps right into the house.',           'Tiny',   array['at home', 'busy days'],          106),
  ('move-53', 'movement', 'Follow a 10-minute gentle mobility routine once',      'Move smoothly through ankles, hips, shoulders, and spine.',       'Steady', array['at home', 'steady'],             107),
  ('move-54', 'movement', 'Stand outside after rain or sunrise for deep breaths', 'Expand your ribs gently while taking in cool, fresh air.',        'Tiny',   array['outside', 'calm', 'seasonal'],   108),

  -- Hydration (54)
  ('hyd-1',  'hydration', 'Drink a glass of water before morning coffee',         'Place a glass beside the kettle the night before as a quiet cue.', 'Tiny',   array['morning', 'at home', 'easy'],    109),
  ('hyd-2',  'hydration', 'Keep a full water glass within arm''s reach',          'Making water easy to see makes gentle sips feel effortless.',     'Tiny',   array['at home', 'busy days'],          110),
  ('hyd-3',  'hydration', 'Have a glass of water alongside each meal',            'Morning, lunch, and dinner already give you a lovely rhythm.',    'Gentle', array['easy', 'at home'],               111),
  ('hyd-4',  'hydration', 'Add lemon, cucumber, or berries to one glass',         'A small touch that turns plain water into something refreshing.', 'Tiny',   array['at home', 'calm'],               112),
  ('hyd-5',  'hydration', 'Sip a warm cup of caffeine-free tea at 3 pm',          'Rooibos, mint, or lemon verbena hydrates softly and warmly.',     'Tiny',   array['afternoon', 'comfort', 'at home'],113),
  ('hyd-6',  'hydration', 'Refill your glass right when you notice it empty',     'One small reset keeps fresh water waiting for you.',              'Tiny',   array['busy days', 'easy'],             114),
  ('hyd-7',  'hydration', 'Drink a small glass of water soon after waking',       'Room-temperature water feels especially gentle first thing.',     'Tiny',   array['morning', 'at home'],            115),
  ('hyd-8',  'hydration', 'Pair your afternoon snack with a tall glass',          'A natural pairing that needs no extra alarm or tracking.',        'Tiny',   array['afternoon', 'easy'],             116),
  ('hyd-9',  'hydration', 'Fill a pretty carafe for the kitchen counter',         'Seeing cool water ready invites calmer sips throughout the day.', 'Gentle', array['at home', 'calm'],               117),
  ('hyd-10', 'hydration', 'Have a sip of water before heading out the door',      'A quick glass before errands, a walk, or a drive.',               'Tiny',   array['outside', 'busy days'],          118),
  ('hyd-11', 'hydration', 'Swap one afternoon fizzy drink for sparkling water',   'A squeeze of orange or lime makes it feel special.',              'Gentle', array['afternoon', 'easy'],             119),
  ('hyd-12', 'hydration', 'End the evening with a few sips of warm water',        'A quiet, soothing ritual while winding down before bed.',         'Tiny',   array['evening', 'calm', 'at home'],    120),
  ('hyd-13', 'hydration', 'Set a fresh glass on your bedside table at night',     'Waiting gently for morning thirst or a quiet midnight sip.',      'Tiny',   array['evening', 'prep', 'at home'],    121),
  ('hyd-14', 'hydration', 'Carry a reusable water bottle when leaving home',      'Slip it in your bag before errands, appointments, or walks.',     'Tiny',   array['outside', 'busy days'],          122),
  ('hyd-15', 'hydration', 'Drink a glass of water right after getting back home', 'A crisp little reset when you kick off your shoes.',              'Tiny',   array['outside', 'easy'],               123),
  ('hyd-16', 'hydration', 'Brew a small pot of iced herbal tea for warm days',    'Hibiscus, peach, or mint chilled in a jug feels refreshing.',     'Gentle', array['seasonal', 'at home', 'calm'],   124),
  ('hyd-17', 'hydration', 'Have a mug of warm lemon water mid-morning',           'Squeeze half a slice of fresh lemon into comfortably warm water.', 'Tiny',  array['morning', 'comfort'],            125),
  ('hyd-18', 'hydration', 'Take three calm sips of water after every bathroom trip','An effortless cue anchored to something you already do.',       'Tiny',   array['easy', 'busy days'],             126),
  ('hyd-19', 'hydration', 'Rinse and refill your water bottle each evening',      'Leaves cool, clean water ready for the morning rush.',            'Tiny',   array['evening', 'prep'],               127),
  ('hyd-20', 'hydration', 'Use a favourite mug or glass just for daytime water',  'A pleasant cup makes drinking water feel welcoming.',             'Tiny',   array['at home', 'mood'],               128),
  ('hyd-21', 'hydration', 'Add fresh mint leaves to a jug of cool water',         'Lightly crush the leaves first to release a gentle scent.',       'Tiny',   array['seasonal', 'at home'],           129),
  ('hyd-22', 'hydration', 'Drink a glass of water after drinking tea or coffee',  'A balanced rhythm that keeps you feeling softly refreshed.',      'Tiny',   array['morning', 'afternoon'],          130),
  ('hyd-23', 'hydration', 'Enjoy a cup of warm ginger tea on cool afternoons',    'A slice of fresh ginger steeped in hot water warms from within.', 'Tiny',   array['afternoon', 'seasonal', 'comfort'],131),
  ('hyd-24', 'hydration', 'Keep a small cup of water near your reading chair',    'Easy to sip slowly while turning pages or knitting.',             'Tiny',   array['at home', 'calm'],               132),
  ('hyd-25', 'hydration', 'Have a glass of water before sitting down to cook',    'Keeps you refreshed while chopping and tending the stove.',       'Tiny',   array['evening', 'at home'],            133),
  ('hyd-26', 'hydration', 'Sip a cup of clear broth on chilly or low-energy days','Warm, gentle, and soothingly hydrating in winter months.',        'Gentle', array['seasonal', 'comfort'],           134),
  ('hyd-27', 'hydration', 'Drink a small glass of water after any walk or stretch','Replenishes gently while you catch your breath.',                'Tiny',   array['outside', 'afternoon'],          135),
  ('hyd-28', 'hydration', 'Float a slice of orange or grapefruit in your water',  'Adds a sunny, bright hint of citrus without extra sugar.',        'Tiny',   array['at home', 'mood'],               136),
  ('hyd-29', 'hydration', 'Place a glass of water next to your laptop each start','One gentle visual cue for focused morning work.',                 'Tiny',   array['morning', 'busy days'],          137),
  ('hyd-30', 'hydration', 'Have a hydrating snack like cucumber, melon, or orange','Crisp, juicy produce counts warmly toward daily hydration.',      'Tiny',   array['afternoon', 'seasonal'],         138),
  ('hyd-31', 'hydration', 'Take a quiet water pause halfway through a long task', 'Step back for ten seconds, sip slowly, and relax your jaw.',      'Tiny',   array['busy days', 'mindful'],          139),
  ('hyd-32', 'hydration', 'Keep a backup filled bottle in the car or work bag',   'Handy on busy days when plans run longer than expected.',         'Gentle', array['outside', 'prep'],               140),
  ('hyd-33', 'hydration', 'Try warm chamomile tea an hour before bedtime',        'Signals a peaceful wind-down while keeping you gently hydrated.', 'Tiny',   array['evening', 'calm', 'comfort'],    141),
  ('hyd-34', 'hydration', 'Switch your second morning coffee to decaf or water',  'Eases afternoon jitters while staying warm and cozy.',            'Gentle', array['morning', 'easy'],               142),
  ('hyd-35', 'hydration', 'Keep filtered or chilled water ready in the fridge',   'Cold, crisp water makes reaching for a glass extra tempting.',    'Gentle', array['prep', 'at home'],               143),
  ('hyd-36', 'hydration', 'Drink half a glass of water before starting dinner',   'A simple, unhurried breath and sip before the first bite.',       'Tiny',   array['evening', 'mindful'],            144),
  ('hyd-37', 'hydration', 'Try a splash of real fruit juice in sparkling water',  'Cranberry, pear, or elderflower make a festive afternoon spritz.', 'Tiny',  array['afternoon', 'mood'],             145),
  ('hyd-38', 'hydration', 'Sip slowly from a glass rather than gulping on the run','Notice the cool temperature and pause for a quiet breath.',      'Tiny',   array['mindful', 'calm'],               146),
  ('hyd-39', 'hydration', 'Choose a caffeine-free cup when hosting or visiting',  'Warm mint or fruit tea keeps conversations relaxed and hydrated.', 'Tiny',  array['outside', 'evening'],            147),
  ('hyd-40', 'hydration', 'Fill a chilled thermos for sunny afternoon errands',   'Cool sips feel genuinely lovely on hot summer afternoons.',       'Gentle', array['outside', 'seasonal'],           148),
  ('hyd-41', 'hydration', 'Pack a gentle herbal tea bag inside your everyday bag','Makes finding a calm warm drink easy anywhere you go.',           'Tiny',   array['outside', 'prep'],               149),
  ('hyd-42', 'hydration', 'Have a glass of water at your lunch transition break', 'Marks the shift out of morning tasks into midday rest.',          'Tiny',   array['lunch', 'mindful'],              150),
  ('hyd-43', 'hydration', 'Try a slice of fresh ginger and lemon in cold water',  'Bright, zesty, and gently refreshing all year round.',            'Tiny',   array['at home', 'afternoon'],          151),
  ('hyd-44', 'hydration', 'Use a straw or tumbler if it helps you sip more easily','Little comfort tweaks make gentle habits stick effortlessly.',   'Tiny',   array['at home', 'easy'],               152),
  ('hyd-45', 'hydration', 'Have a glass of water when you take daily vitamins',   'Pairs two quick care habits into one easy moment.',               'Tiny',   array['morning', 'easy'],               153),
  ('hyd-46', 'hydration', 'Steep fresh rosemary or thyme briefly in warm water',  'An aromatic, soothing twist straight from a kitchen herb pot.',   'Tiny',   array['at home', 'calm', 'seasonal'],   154),
  ('hyd-47', 'hydration', 'Check gently whether afternoon tiredness feels like thirst','Pause for a cool glass of water before reaching for snacks.', 'Tiny',  array['afternoon', 'mindful'],          155),
  ('hyd-48', 'hydration', 'Serve a jug of table water whenever sharing dinner',   'Makes hydration feel warm, social, and completely natural.',      'Gentle', array['evening', 'at home'],            156),
  ('hyd-49', 'hydration', 'Notice your water temperature preference—cool, room, or warm','Drink the temperature that actually feels best to your body.',   'Tiny',   array['mindful', 'easy'],               157),
  ('hyd-50', 'hydration', 'Take a couple of sips while waiting for the kettle',   'Turns two quiet waiting minutes into easy morning hydration.',    'Tiny',   array['morning', 'easy'],               158),
  ('hyd-51', 'hydration', 'Enjoy a small glass of coconut water after hot errands','Light, gently sweet, and refreshing on warm days.',              'Tiny',   array['outside', 'seasonal'],           159),
  ('hyd-52', 'hydration', 'Keep an extra glass beside the couch during TV time',  'Easy evening sips without having to pause your show.',            'Tiny',   array['evening', 'at home'],            160),
  ('hyd-53', 'hydration', 'Do a gentle mid-day bottle refill when stepping up',    'Top up right after lunch so the afternoon starts prepared.',      'Tiny',   array['lunch', 'busy days'],            161),
  ('hyd-54', 'hydration', 'Leave a clean empty glass waiting beside the sink',    'A tiny welcoming cue to refill before your next quiet pause.',    'Tiny',   array['at home', 'prep'],               162)
on conflict (id) do update set
  category   = excluded.category,
  title      = excluded.title,
  tip        = excluded.tip,
  effort     = excluded.effort,
  tags       = excluded.tags,
  sort_order = excluded.sort_order;

-- ============================================================================
-- 3. PROFILES (1 private row per user)
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

drop policy if exists "Users manage their own profile" on public.profiles;
create policy "Users manage their own profile"
  on public.profiles
  for all
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

revoke all on table public.profiles from public, anon, authenticated;
grant select, insert, update, delete on table public.profiles to authenticated;

-- ============================================================================
-- 4. USER PREFERENCES (Monday default, Sunday selectable; NO hardcoded TZ)
-- ============================================================================
-- Security model:
--   - Authenticated users may SELECT their own row and UPDATE only `timezone`
--     and `last_backup_at`.
--   - `week_start_day`, `pending_week_start_day`, and `week_start_effective_date`
--     are NOT directly writable by clients; they change ONLY through:
--       * public.request_week_start_change(target_day)
--       * public.cancel_week_start_change()
--       * public.create_weekly_plan_with_habits(...) (completes transition)
create table if not exists public.user_preferences (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  week_start_day text not null default 'monday' check (week_start_day in ('monday', 'sunday')),
  pending_week_start_day text check (pending_week_start_day in ('monday', 'sunday')),
  week_start_effective_date date,
  timezone text, -- Intentionally NULL until detected from device or chosen in Settings
  last_backup_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint chk_timezone_non_empty check (timezone is null or length(btrim(timezone)) > 0),
  constraint chk_pending_week_start_pair check (
    (pending_week_start_day is null and week_start_effective_date is null)
    or
    (pending_week_start_day is not null and week_start_effective_date is not null and pending_week_start_day <> week_start_day)
  ),
  constraint chk_pending_effective_weekday check (
    week_start_effective_date is null
    or (pending_week_start_day = 'monday' and extract(isodow from week_start_effective_date) = 1)
    or (pending_week_start_day = 'sunday' and extract(isodow from week_start_effective_date) = 7)
  )
);

-- Upgrade-safe adjustments (preserves existing saved values)
alter table public.user_preferences add column if not exists pending_week_start_day text;
alter table public.user_preferences add column if not exists week_start_effective_date date;
alter table public.user_preferences alter column timezone drop default;
alter table public.user_preferences alter column timezone drop not null;
alter table public.user_preferences drop constraint if exists chk_timezone_non_empty;
alter table public.user_preferences drop constraint if exists chk_pending_week_start_day;
alter table public.user_preferences drop constraint if exists chk_pending_week_start_pair;
alter table public.user_preferences drop constraint if exists chk_pending_effective_weekday;
alter table public.user_preferences
  add constraint chk_timezone_non_empty
    check (timezone is null or length(btrim(timezone)) > 0),
  add constraint chk_pending_week_start_day
    check (pending_week_start_day is null or pending_week_start_day in ('monday', 'sunday')),
  add constraint chk_pending_week_start_pair
    check (
      (pending_week_start_day is null and week_start_effective_date is null)
      or
      (pending_week_start_day is not null and week_start_effective_date is not null and pending_week_start_day <> week_start_day)
    ),
  add constraint chk_pending_effective_weekday
    check (
      week_start_effective_date is null
      or (pending_week_start_day = 'monday' and extract(isodow from week_start_effective_date) = 1)
      or (pending_week_start_day = 'sunday' and extract(isodow from week_start_effective_date) = 7)
    );

-- Validates that non-NULL timezone values are real PostgreSQL/IANA timezone names.
-- Never substitutes UTC or sets a default.
create or replace function public.validate_user_timezone()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.timezone is not null then
    new.timezone := pg_catalog.btrim(new.timezone);

    if new.timezone = '' then
      raise exception 'Timezone cannot be blank; use NULL or a valid PostgreSQL/IANA timezone name.';
    end if;

    if not exists (
      select 1
      from pg_catalog.pg_timezone_names tzn
      where tzn.name = new.timezone
    ) then
      raise exception 'Invalid timezone name (%). Use a valid PostgreSQL/IANA timezone name (for example, America/Chicago or Europe/London).',
        new.timezone;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.validate_user_timezone() from public, anon, authenticated;

drop trigger if exists trg_user_preferences_validate_timezone on public.user_preferences;
create trigger trg_user_preferences_validate_timezone
  before insert or update of timezone on public.user_preferences
  for each row execute function public.validate_user_timezone();

drop trigger if exists trg_user_preferences_updated_at on public.user_preferences;
create trigger trg_user_preferences_updated_at
  before update on public.user_preferences
  for each row execute function public.set_updated_at();

alter table public.user_preferences enable row level security;

drop policy if exists "Users manage their own preferences" on public.user_preferences;
drop policy if exists "Users read their own preferences" on public.user_preferences;
drop policy if exists "Users update their own safe preferences" on public.user_preferences;

create policy "Users read their own preferences"
  on public.user_preferences
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Users update their own safe preferences"
  on public.user_preferences
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.user_preferences from public, anon, authenticated;
grant select on table public.user_preferences to authenticated;
grant update (timezone, last_backup_at) on table public.user_preferences to authenticated;

-- ============================================================================
-- 5. USER HABITS (Personal editable library, seeded from starter_habits)
-- ============================================================================
create table if not exists public.user_habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  starter_habit_id text references public.starter_habits(id) on delete set null,
  category text not null check (category in ('food', 'movement', 'hydration')),
  title text not null,
  tip text not null default '',
  effort text not null default 'Gentle' check (effort in ('Tiny', 'Gentle', 'Steady')),
  tags text[] not null default '{}',
  is_favourite boolean not null default false,
  is_paused boolean not null default false,
  is_custom boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_user_habits_unique_starter
  on public.user_habits (user_id, starter_habit_id)
  where starter_habit_id is not null;

create index if not exists idx_user_habits_user_cat
  on public.user_habits (user_id, category);

drop trigger if exists trg_user_habits_updated_at on public.user_habits;
create trigger trg_user_habits_updated_at
  before update on public.user_habits
  for each row execute function public.set_updated_at();

alter table public.user_habits enable row level security;

drop policy if exists "Users manage their own habits" on public.user_habits;
create policy "Users manage their own habits"
  on public.user_habits
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.user_habits from public, anon, authenticated;
grant select, insert, update, delete on table public.user_habits to authenticated;

-- ============================================================================
-- 6. WEEKLY PLANS (7-day standard weeks + rare transition bridge)
-- ============================================================================
-- Security model:
--   - Authenticated users may SELECT their own plans and UPDATE `weekly_note`.
--   - Direct INSERT, DELETE, and date/type/day changes are REVOKED so clients
--     cannot bypass continuity, transition, or 3-habit completeness rules.
--   - New plans are created exclusively via `create_weekly_plan_with_habits()`.
create table if not exists public.weekly_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  week_start_date date not null,
  week_end_date date not null,
  week_start_day text not null default 'monday' check (week_start_day in ('monday', 'sunday')),
  plan_type text not null default 'standard' check (plan_type in ('standard', 'transition')),
  weekly_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_user_week_start unique (user_id, week_start_date)
);

alter table public.weekly_plans add column if not exists plan_type text not null default 'standard';
alter table public.weekly_plans drop constraint if exists chk_week_plan_type;
alter table public.weekly_plans drop constraint if exists chk_week_range;
alter table public.weekly_plans drop constraint if exists chk_week_exact_7_days;
alter table public.weekly_plans drop constraint if exists chk_week_exact_duration;
alter table public.weekly_plans drop constraint if exists chk_week_start_day_matches;

alter table public.weekly_plans
  add constraint chk_week_plan_type
    check (plan_type in ('standard', 'transition')),
  add constraint chk_week_exact_duration
    check (
      (plan_type = 'standard' and week_end_date = week_start_date + 6)
      or
      (plan_type = 'transition' and week_start_day = 'monday' and week_end_date = week_start_date + 5)
      or
      (plan_type = 'transition' and week_start_day = 'sunday' and week_end_date = week_start_date)
    ),
  add constraint chk_week_start_day_matches
    check (
      (week_start_day = 'monday' and extract(isodow from week_start_date) = 1)
      or
      (week_start_day = 'sunday' and extract(isodow from week_start_date) = 7)
    );

create index if not exists idx_weekly_plans_user_dates
  on public.weekly_plans (user_id, week_start_date desc);

drop trigger if exists trg_weekly_plans_updated_at on public.weekly_plans;
create trigger trg_weekly_plans_updated_at
  before update on public.weekly_plans
  for each row execute function public.set_updated_at();

-- Prevent ANY two weekly plans for the same user from overlapping (defense-in-depth)
create or replace function public.validate_weekly_plan_no_overlap()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_conflict_start date;
  v_conflict_end date;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(new.user_id::text));

  select wp.week_start_date, wp.week_end_date
    into v_conflict_start, v_conflict_end
  from public.weekly_plans wp
  where wp.user_id = new.user_id
    and wp.id is distinct from new.id
    and wp.week_start_date <= new.week_end_date
    and wp.week_end_date >= new.week_start_date
  limit 1;

  if found then
    raise exception 'Weekly plan (% to %) overlaps with existing weekly plan (% to %).',
      new.week_start_date, new.week_end_date, v_conflict_start, v_conflict_end;
  end if;

  return new;
end;
$$;

revoke all on function public.validate_weekly_plan_no_overlap() from public, anon, authenticated;

drop trigger if exists trg_weekly_plans_no_overlap on public.weekly_plans;
create trigger trg_weekly_plans_no_overlap
  before insert or update of user_id, week_start_date, week_end_date on public.weekly_plans
  for each row execute function public.validate_weekly_plan_no_overlap();

-- Guard: prevent moving/shrinking a weekly_plan date range past existing check-ins
create or replace function public.validate_weekly_plan_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.daily_check_ins dci
    join public.weekly_habits wh on wh.id = dci.weekly_habit_id
    where wh.weekly_plan_id = new.id
      and (dci.entry_date < new.week_start_date or dci.entry_date > new.week_end_date)
  ) then
    raise exception 'Cannot change week dates because existing check-ins would fall outside % to %.',
      new.week_start_date, new.week_end_date;
  end if;

  return new;
end;
$$;

revoke all on function public.validate_weekly_plan_update() from public, anon, authenticated;

drop trigger if exists trg_weekly_plans_validate_dates on public.weekly_plans;
create trigger trg_weekly_plans_validate_dates
  before update of week_start_date, week_end_date, plan_type on public.weekly_plans
  for each row execute function public.validate_weekly_plan_update();

alter table public.weekly_plans enable row level security;

drop policy if exists "Users manage their own weekly plans" on public.weekly_plans;
drop policy if exists "Users read their own weekly plans" on public.weekly_plans;
drop policy if exists "Users update their own weekly note" on public.weekly_plans;

create policy "Users read their own weekly plans"
  on public.weekly_plans
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Users update their own weekly note"
  on public.weekly_plans
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.weekly_plans from public, anon, authenticated;
grant select on table public.weekly_plans to authenticated;
grant update (weekly_note) on table public.weekly_plans to authenticated;

-- ============================================================================
-- 7. WEEKLY HABITS (Exactly 1 per category + frozen snapshots for history)
-- ============================================================================
-- Security model:
--   - Authenticated users may SELECT their own weekly habits and UPDATE only
--     `outcome` (keep/repeat/replace) and `review_note`.
--   - Direct INSERT, DELETE, and snapshot/category/plan changes are REVOKED.
--   - Creation happens ONLY via `create_weekly_plan_with_habits()`.
--   - Swapping a habit in the latest week happens ONLY via `replace_weekly_habit()`.
--   - A deferred constraint trigger guarantees at COMMIT time that every
--     existing `weekly_plans` row has EXACTLY 3 rows (food, movement, hydration).
create table if not exists public.weekly_habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  weekly_plan_id uuid not null references public.weekly_plans(id) on delete cascade,
  category text not null check (category in ('food', 'movement', 'hydration')),
  habit_id uuid references public.user_habits(id) on delete set null,
  title_snapshot text not null,
  tip_snapshot text not null default '',
  effort_snapshot text not null default 'Gentle' check (effort_snapshot in ('Tiny', 'Gentle', 'Steady')),
  outcome text check (outcome in ('keep', 'repeat', 'replace')),
  review_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_weekly_plan_category unique (weekly_plan_id, category)
);

create index if not exists idx_weekly_habits_user_plan
  on public.weekly_habits (user_id, weekly_plan_id);

drop trigger if exists trg_weekly_habits_updated_at on public.weekly_habits;
create trigger trg_weekly_habits_updated_at
  before update on public.weekly_habits
  for each row execute function public.set_updated_at();

-- Deferred invariant check: at transaction COMMIT, any existing weekly_plan
-- MUST contain exactly 3 distinct categories: food, movement, hydration.
-- Skips cleanly if the parent plan itself was cascade-deleted (e.g. account deletion).
create or replace function public.enforce_complete_weekly_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan_id uuid;
  v_plan_exists boolean;
  v_count integer;
begin
  if tg_table_name = 'weekly_plans' then
    v_plan_id := new.id;
  elsif tg_op = 'DELETE' then
    v_plan_id := old.weekly_plan_id;
  else
    v_plan_id := new.weekly_plan_id;
  end if;

  select exists(
    select 1 from public.weekly_plans wp where wp.id = v_plan_id
  ) into v_plan_exists;

  if not v_plan_exists then
    return null;
  end if;

  select count(distinct wh.category)
    into v_count
  from public.weekly_habits wh
  where wh.weekly_plan_id = v_plan_id;

  if v_count <> 3 then
    raise exception 'Weekly plan (%) must contain exactly one food, one movement, and one hydration habit (found %).',
      v_plan_id, v_count;
  end if;

  return null;
end;
$$;

revoke all on function public.enforce_complete_weekly_plan() from public, anon, authenticated;

drop trigger if exists trg_weekly_plans_require_three_habits on public.weekly_plans;
create constraint trigger trg_weekly_plans_require_three_habits
  after insert on public.weekly_plans
  deferrable initially deferred
  for each row execute function public.enforce_complete_weekly_plan();

drop trigger if exists trg_weekly_habits_require_three_habits on public.weekly_habits;
create constraint trigger trg_weekly_habits_require_three_habits
  after insert or update of weekly_plan_id, category or delete on public.weekly_habits
  deferrable initially deferred
  for each row execute function public.enforce_complete_weekly_plan();

alter table public.weekly_habits enable row level security;

drop policy if exists "Users read their own weekly habits" on public.weekly_habits;
drop policy if exists "Users insert their own weekly habits" on public.weekly_habits;
drop policy if exists "Users update their own weekly habits" on public.weekly_habits;
drop policy if exists "Users delete their own weekly habits" on public.weekly_habits;
drop policy if exists "Users update their own weekly habit review" on public.weekly_habits;

create policy "Users read their own weekly habits"
  on public.weekly_habits
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Users update their own weekly habit review"
  on public.weekly_habits
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.weekly_habits from public, anon, authenticated;
grant select on table public.weekly_habits to authenticated;
grant update (outcome, review_note) on table public.weekly_habits to authenticated;

-- ============================================================================
-- 8. DAILY CHECK-INS (No row = Not recorded; 'rest' = intentional Rest Day)
-- ============================================================================
create table if not exists public.daily_check_ins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  weekly_habit_id uuid not null references public.weekly_habits(id) on delete cascade,
  entry_date date not null,
  category text not null check (category in ('food', 'movement', 'hydration')),
  status text not null check (status in ('done', 'partial', 'rest')),
  client_updated_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint uq_user_date_category unique (user_id, entry_date, category)
);

create index if not exists idx_daily_check_ins_user_date
  on public.daily_check_ins (user_id, entry_date desc);

create index if not exists idx_daily_check_ins_weekly_habit
  on public.daily_check_ins (weekly_habit_id);

-- Validates ownership, matching category, and entry_date inside the plan's range.
-- Locks the referenced weekly_habits row FOR KEY SHARE so a concurrent call to
-- replace_weekly_habit() (which locks FOR UPDATE) cannot race with a check-in.
create or replace function public.validate_daily_check_in()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start date;
  v_end date;
  v_wh_user uuid;
  v_wh_cat text;
begin
  select wp.week_start_date, wp.week_end_date, wh.user_id, wh.category
    into v_start, v_end, v_wh_user, v_wh_cat
  from public.weekly_habits wh
  join public.weekly_plans wp on wp.id = wh.weekly_plan_id
  where wh.id = new.weekly_habit_id
    and wp.user_id = new.user_id
  for key share of wh;

  if not found then
    raise exception 'Referenced weekly habit was not found for this user.';
  end if;

  if v_wh_user <> new.user_id then
    raise exception 'Daily check-in user must match the weekly habit owner.';
  end if;

  if v_wh_cat <> new.category then
    raise exception 'Daily check-in category (%) must match weekly habit category (%).',
      new.category, v_wh_cat;
  end if;

  if new.entry_date < v_start or new.entry_date > v_end then
    raise exception 'Check-in date (%) must fall within the weekly plan range (% to %).',
      new.entry_date, v_start, v_end;
  end if;

  return new;
end;
$$;

revoke all on function public.validate_daily_check_in() from public, anon, authenticated;

drop trigger if exists trg_daily_check_ins_validate on public.daily_check_ins;
create trigger trg_daily_check_ins_validate
  before insert or update on public.daily_check_ins
  for each row execute function public.validate_daily_check_in();

drop trigger if exists trg_daily_check_ins_updated_at on public.daily_check_ins;
create trigger trg_daily_check_ins_updated_at
  before update on public.daily_check_ins
  for each row execute function public.set_updated_at();

alter table public.daily_check_ins enable row level security;

drop policy if exists "Users read their own check-ins" on public.daily_check_ins;
create policy "Users read their own check-ins"
  on public.daily_check_ins
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users insert their own check-ins" on public.daily_check_ins;
create policy "Users insert their own check-ins"
  on public.daily_check_ins
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.weekly_habits wh
      where wh.id = daily_check_ins.weekly_habit_id
        and wh.user_id = auth.uid()
        and wh.category = daily_check_ins.category
    )
  );

drop policy if exists "Users update their own check-ins" on public.daily_check_ins;
create policy "Users update their own check-ins"
  on public.daily_check_ins
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.weekly_habits wh
      where wh.id = daily_check_ins.weekly_habit_id
        and wh.user_id = auth.uid()
        and wh.category = daily_check_ins.category
    )
  );

drop policy if exists "Users delete their own check-ins" on public.daily_check_ins;
create policy "Users delete their own check-ins"
  on public.daily_check_ins
  for delete
  to authenticated
  using (auth.uid() = user_id);

revoke all on table public.daily_check_ins from public, anon, authenticated;
grant select, insert, update, delete on table public.daily_check_ins to authenticated;

-- ============================================================================
-- 9. DAILY REFLECTIONS (One optional free-text journal note per date)
-- ============================================================================
create table if not exists public.daily_reflections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date date not null,
  note text not null default '',
  client_updated_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint uq_user_reflection_date unique (user_id, entry_date)
);

create index if not exists idx_daily_reflections_user_date
  on public.daily_reflections (user_id, entry_date desc);

drop trigger if exists trg_daily_reflections_updated_at on public.daily_reflections;
create trigger trg_daily_reflections_updated_at
  before update on public.daily_reflections
  for each row execute function public.set_updated_at();

alter table public.daily_reflections enable row level security;

drop policy if exists "Users manage their own reflections" on public.daily_reflections;
create policy "Users manage their own reflections"
  on public.daily_reflections
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on table public.daily_reflections from public, anon, authenticated;
grant select, insert, update, delete on table public.daily_reflections to authenticated;

-- ============================================================================
-- 10. SECURE RPC: Request Week-Start Preference Change (Monday <-> Sunday)
-- ============================================================================
-- SECURITY DEFINER is used solely because direct client updates to
-- `week_start_day`, `pending_week_start_day`, and `week_start_effective_date`
-- are revoked. Every query strictly scopes to `auth.uid()`.
create or replace function public.request_week_start_change(
  p_target_week_start_day text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_prefs public.user_preferences%rowtype;
  v_latest public.weekly_plans%rowtype;
  v_bridge_start date;
  v_bridge_end date;
  v_effective_date date;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to change your week-start preference.';
  end if;

  if p_target_week_start_day is null or p_target_week_start_day not in ('monday', 'sunday') then
    raise exception 'Target week-start day is required and must be monday or sunday.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_user_id::text));

  insert into public.user_preferences (user_id, week_start_day, timezone)
  values (v_user_id, 'monday', null)
  on conflict (user_id) do nothing;

  select * into v_prefs
  from public.user_preferences
  where user_id = v_user_id
  for update;

  if v_prefs.pending_week_start_day is not null then
    raise exception 'A week-start change to % (effective %) is already pending. Cancel it first if allowed.',
      v_prefs.pending_week_start_day, v_prefs.week_start_effective_date;
  end if;

  if v_prefs.week_start_day = p_target_week_start_day then
    raise exception 'Your week-start preference is already set to %.', p_target_week_start_day;
  end if;

  select * into v_latest
  from public.weekly_plans
  where user_id = v_user_id
  order by week_end_date desc
  limit 1;

  -- Brand-new account with no weekly plans: switch immediately (no bridge needed)
  if not found then
    update public.user_preferences
    set week_start_day = p_target_week_start_day,
        pending_week_start_day = null,
        week_start_effective_date = null
    where user_id = v_user_id;

    return pg_catalog.jsonb_build_object(
      'status', 'applied_immediately',
      'week_start_day', p_target_week_start_day,
      'effective_date', null
    );
  end if;

  if v_latest.plan_type <> 'standard' then
    raise exception 'Cannot request a new week-start change while a transition bridge plan is active.';
  end if;

  if v_latest.week_start_day <> v_prefs.week_start_day then
    raise exception 'Latest weekly plan (%) does not match your active week-start preference (%).',
      v_latest.week_start_day, v_prefs.week_start_day;
  end if;

  -- Calculate exact continuous bridge + effective date from the latest existing plan
  v_bridge_start := v_latest.week_end_date + 1;

  if v_prefs.week_start_day = 'monday' and p_target_week_start_day = 'sunday' then
    -- Existing Monday-Sunday -> Bridge Mon-Sat (6 days) -> New Sunday-Saturday (7 days)
    v_bridge_end := v_bridge_start + 5;
    v_effective_date := v_bridge_end + 1;
  else
    -- Existing Sunday-Saturday -> Bridge Sun only (1 day) -> New Monday-Sunday (7 days)
    v_bridge_end := v_bridge_start;
    v_effective_date := v_bridge_end + 1;
  end if;

  update public.user_preferences
  set pending_week_start_day = p_target_week_start_day,
      week_start_effective_date = v_effective_date
  where user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'status', 'scheduled',
    'current_week_start_day', v_prefs.week_start_day,
    'pending_week_start_day', p_target_week_start_day,
    'bridge_start_date', v_bridge_start,
    'bridge_end_date', v_bridge_end,
    'effective_date', v_effective_date
  );
end;
$$;

revoke all on function public.request_week_start_change(text) from public, anon;
grant execute on function public.request_week_start_change(text) to authenticated;

-- ============================================================================
-- 11. SECURE RPC: Cancel Pending Week-Start Change (Before Bridge Begins)
-- ============================================================================
create or replace function public.cancel_week_start_change()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_prefs public.user_preferences%rowtype;
  v_latest public.weekly_plans%rowtype;
  v_bridge_start date;
  v_today date;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to cancel a week-start change.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_user_id::text));

  select * into v_prefs
  from public.user_preferences
  where user_id = v_user_id
  for update;

  if not found or v_prefs.pending_week_start_day is null then
    raise exception 'There is no pending week-start change to cancel.';
  end if;

  select * into v_latest
  from public.weekly_plans
  where user_id = v_user_id
  order by week_end_date desc
  limit 1;

  -- If the transition bridge plan has already been created, cancellation is forbidden
  if found and v_latest.plan_type = 'transition' then
    raise exception 'Cannot cancel: the transition bridge week (% to %) has already been created. Complete the switch on % first.',
      v_latest.week_start_date, v_latest.week_end_date, v_prefs.week_start_effective_date;
  end if;

  -- Compute expected bridge start date from the pending effective date
  if v_prefs.pending_week_start_day = 'sunday' then
    v_bridge_start := v_prefs.week_start_effective_date - 6;
  else
    v_bridge_start := v_prefs.week_start_effective_date - 1;
  end if;

  -- Fail-closed date check: if the user's local timezone has not been saved yet,
  -- we cannot safely confirm whether the transition bridge date has arrived.
  -- Do NOT fall back to UTC or bypass the date check.
  if v_prefs.timezone is null then
    raise exception 'Cannot confirm cancellation because your local timezone is not set yet. Save your timezone in Settings first so we can verify the transition bridge (%) has not begun.',
      v_bridge_start;
  end if;

  v_today := (pg_catalog.now() at time zone v_prefs.timezone)::date;
  if v_today >= v_bridge_start then
    raise exception 'Cannot cancel: the transition bridge date (%) has already arrived.', v_bridge_start;
  end if;

  update public.user_preferences
  set pending_week_start_day = null,
      week_start_effective_date = null
  where user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'status', 'cancelled',
    'week_start_day', v_prefs.week_start_day
  );
end;
$$;

revoke all on function public.cancel_week_start_change() from public, anon;
grant execute on function public.cancel_week_start_change() to authenticated;

-- ============================================================================
-- 12. SECURE RPC: Create Continuous, Complete 3-Habit Plan (Standard/Bridge)
-- ============================================================================
-- Strictly enforces inside ONE atomic transaction:
--   1) Caller must be signed in (auth.uid()).
--   2) First-ever plan: must be 'standard' and match user's current week_start_day.
--   3) Every subsequent plan: MUST start exactly 1 day after the previous plan ends
--      (NO gaps, NO overlaps, NO out-of-order plans).
--   4) Pending transition rules:
--        - No pending change      -> ONLY 'standard' with current week_start_day.
--        - Pending + latest=std   -> ONLY 'transition' bridge with old week_start_day
--                                    and exact bridge dates. Pending stays active.
--        - Pending + latest=trans -> ONLY 'standard' with new pending week_start_day
--                                    starting on week_start_effective_date. Clears
--                                    pending & activates new preference atomically.
--   5) All 3 habits (Food, Movement, Hydration) must belong to auth.uid() and
--      match their categories. Deferred trigger also guarantees count = 3.
drop function if exists public.create_weekly_plan_with_habits(date, text, uuid, uuid, uuid, text);

create or replace function public.create_weekly_plan_with_habits(
  p_week_start_date date,
  p_week_start_day text,
  p_food_habit_id uuid,
  p_movement_habit_id uuid,
  p_hydration_habit_id uuid,
  p_weekly_note text default '',
  p_plan_type text default 'standard'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_prefs public.user_preferences%rowtype;
  v_latest public.weekly_plans%rowtype;
  v_has_latest boolean := false;
  v_expected_start date;
  v_expected_bridge_start date;
  v_expected_bridge_end date;
  v_end_date date;
  v_complete_transition boolean := false;
  v_plan_id uuid;
  v_food public.user_habits%rowtype;
  v_move public.user_habits%rowtype;
  v_hyd  public.user_habits%rowtype;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to create a weekly plan.';
  end if;

  if p_week_start_day is null or p_week_start_day not in ('monday', 'sunday') then
    raise exception 'week_start_day is required and must be monday or sunday.';
  end if;

  if p_plan_type is null or p_plan_type not in ('standard', 'transition') then
    raise exception 'plan_type is required and must be standard or transition.';
  end if;

  if p_week_start_date is null then
    raise exception 'week_start_date is required.';
  end if;

  if p_food_habit_id is null then
    raise exception 'A Food habit ID is required.';
  end if;

  if p_movement_habit_id is null then
    raise exception 'A Movement habit ID is required.';
  end if;

  if p_hydration_habit_id is null then
    raise exception 'A Hydration habit ID is required.';
  end if;

  if (p_week_start_day = 'monday' and extract(isodow from p_week_start_date) <> 1)
     or (p_week_start_day = 'sunday' and extract(isodow from p_week_start_date) <> 7) then
    raise exception 'week_start_date (%) does not match week_start_day (%).',
      p_week_start_date, p_week_start_day;
  end if;

  -- Serialize all plan/preference changes per user
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_user_id::text));

  insert into public.user_preferences (user_id, week_start_day, timezone)
  values (v_user_id, 'monday', null)
  on conflict (user_id) do nothing;

  select * into v_prefs
  from public.user_preferences
  where user_id = v_user_id
  for update;

  select * into v_latest
  from public.weekly_plans
  where user_id = v_user_id
  order by week_end_date desc
  limit 1;
  v_has_latest := found;

  if not v_has_latest then
    -- FIRST-EVER PLAN: must be standard, match active preference, no pending change
    if p_plan_type <> 'standard' then
      raise exception 'Your first weekly plan must be a standard 7-day week.';
    end if;
    if v_prefs.pending_week_start_day is not null then
      raise exception 'Unexpected pending week-start change on account with no weekly plans.';
    end if;
    if p_week_start_day <> v_prefs.week_start_day then
      raise exception 'Your first weekly plan must start on your active preference (%).',
        v_prefs.week_start_day;
    end if;
    v_end_date := p_week_start_date + 6;

  else
    -- CONTINUITY RULE: every subsequent plan must start exactly 1 day after the previous ends
    v_expected_start := v_latest.week_end_date + 1;
    if p_week_start_date <> v_expected_start then
      raise exception 'Weekly plan must start on % (the day after your previous plan ended on %), not %.',
        v_expected_start, v_latest.week_end_date, p_week_start_date;
    end if;

    if v_prefs.pending_week_start_day is null then
      -- No pending switch: ONLY standard 7-day weeks matching current week_start_day
      if p_plan_type <> 'standard' then
        raise exception 'A transition bridge plan can only be created when a week-start change is pending.';
      end if;
      if p_week_start_day <> v_prefs.week_start_day then
        raise exception 'Next plan must use your active week-start day (%). Request a week-start change first.',
          v_prefs.week_start_day;
      end if;
      v_end_date := p_week_start_date + 6;

    elsif v_latest.plan_type = 'standard' then
      -- Pending switch waiting for its ONE-TIME transition bridge
      if v_prefs.week_start_day = 'monday' and v_prefs.pending_week_start_day = 'sunday' then
        v_expected_bridge_start := v_prefs.week_start_effective_date - 6;
        v_expected_bridge_end   := v_prefs.week_start_effective_date - 1;
      elsif v_prefs.week_start_day = 'sunday' and v_prefs.pending_week_start_day = 'monday' then
        v_expected_bridge_start := v_prefs.week_start_effective_date - 1;
        v_expected_bridge_end   := v_prefs.week_start_effective_date - 1;
      else
        raise exception 'Pending week-start change state is invalid.';
      end if;

      if p_plan_type <> 'transition' then
        raise exception 'Expected transition bridge plan (% to %) before starting % weeks.',
          v_expected_bridge_start, v_expected_bridge_end, v_prefs.pending_week_start_day;
      end if;
      if p_week_start_day <> v_prefs.week_start_day then
        raise exception 'Transition bridge must use your current week-start day (%), not %.',
          v_prefs.week_start_day, p_week_start_day;
      end if;
      if p_week_start_date <> v_expected_bridge_start then
        raise exception 'Transition bridge must start on %, not %.',
          v_expected_bridge_start, p_week_start_date;
      end if;
      v_end_date := v_expected_bridge_end;

    elsif v_latest.plan_type = 'transition' then
      -- Transition bridge just finished: next plan MUST be the first standard plan on the NEW day
      if p_plan_type <> 'standard' then
        raise exception 'Transition bridge is already complete. Next plan must be a standard % week starting %.',
          v_prefs.pending_week_start_day, v_prefs.week_start_effective_date;
      end if;
      if p_week_start_day <> v_prefs.pending_week_start_day then
        raise exception 'First week after transition must use your new week-start day (%), not %.',
          v_prefs.pending_week_start_day, p_week_start_day;
      end if;
      if p_week_start_date <> v_prefs.week_start_effective_date then
        raise exception 'First week after transition must start on %, not %.',
          v_prefs.week_start_effective_date, p_week_start_date;
      end if;
      v_end_date := p_week_start_date + 6;
      v_complete_transition := true;

    else
      raise exception 'Unexpected previous plan type (%).', v_latest.plan_type;
    end if;
  end if;

  -- Validate all 3 habits belong strictly to auth.uid() and match their categories
  select * into v_food from public.user_habits
   where id = p_food_habit_id and user_id = v_user_id and category = 'food';
  if not found then
    raise exception 'Selected Food habit was not found in your library.';
  end if;

  select * into v_move from public.user_habits
   where id = p_movement_habit_id and user_id = v_user_id and category = 'movement';
  if not found then
    raise exception 'Selected Movement habit was not found in your library.';
  end if;

  select * into v_hyd from public.user_habits
   where id = p_hydration_habit_id and user_id = v_user_id and category = 'hydration';
  if not found then
    raise exception 'Selected Hydration habit was not found in your library.';
  end if;

  insert into public.weekly_plans (
    user_id, week_start_date, week_end_date, week_start_day, plan_type, weekly_note
  )
  values (
    v_user_id,
    p_week_start_date,
    v_end_date,
    p_week_start_day,
    p_plan_type,
    coalesce(p_weekly_note, '')
  )
  returning id into v_plan_id;

  insert into public.weekly_habits (
    user_id, weekly_plan_id, category, habit_id,
    title_snapshot, tip_snapshot, effort_snapshot
  )
  values
    (v_user_id, v_plan_id, 'food',      v_food.id, v_food.title, v_food.tip, v_food.effort),
    (v_user_id, v_plan_id, 'movement',  v_move.id, v_move.title, v_move.tip, v_move.effort),
    (v_user_id, v_plan_id, 'hydration', v_hyd.id,  v_hyd.title,  v_hyd.tip,  v_hyd.effort);

  -- Atomically activate the new week-start day when the first new standard week is created
  if v_complete_transition then
    update public.user_preferences
    set week_start_day = v_prefs.pending_week_start_day,
        pending_week_start_day = null,
        week_start_effective_date = null
    where user_id = v_user_id;
  end if;

  return v_plan_id;
end;
$$;

revoke all on function public.create_weekly_plan_with_habits(date, text, uuid, uuid, uuid, text, text)
  from public, anon;
grant execute on function public.create_weekly_plan_with_habits(date, text, uuid, uuid, uuid, text, text)
  to authenticated;

-- ============================================================================
-- 13. SECURE RPC: Swap a Habit Inside the Latest Weekly Plan Only
-- ============================================================================
-- Preserves mid-week habit swaps without allowing direct edits to snapshots,
-- categories, or past historical weekly plans.
create or replace function public.replace_weekly_habit(
  p_weekly_plan_id uuid,
  p_category text,
  p_new_habit_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_latest_plan_id uuid;
  v_weekly_habit_id uuid;
  v_habit public.user_habits%rowtype;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to swap a weekly habit.';
  end if;

  if p_weekly_plan_id is null then
    raise exception 'Weekly plan ID is required.';
  end if;

  if p_category is null or p_category not in ('food', 'movement', 'hydration') then
    raise exception 'Category is required and must be food, movement, or hydration.';
  end if;

  if p_new_habit_id is null then
    raise exception 'A replacement habit ID is required.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_user_id::text));

  select wp.id into v_latest_plan_id
  from public.weekly_plans wp
  where wp.user_id = v_user_id
  order by wp.week_end_date desc
  limit 1;

  if not found or v_latest_plan_id <> p_weekly_plan_id then
    raise exception 'Only your latest weekly plan can swap habits; past weeks stay preserved for history.';
  end if;

  select wh.id into v_weekly_habit_id
  from public.weekly_habits wh
  where wh.weekly_plan_id = p_weekly_plan_id
    and wh.user_id = v_user_id
    and wh.category = p_category
  for update;

  if not found then
    raise exception 'Weekly habit slot not found for this plan and category.';
  end if;

  -- Protect recorded history: never overwrite the snapshot once check-ins exist
  if exists (
    select 1
    from public.daily_check_ins dci
    where dci.weekly_habit_id = v_weekly_habit_id
  ) then
    raise exception 'This habit cannot be replaced because daily check-ins have already been recorded for it this week. You can choose a new habit next week.';
  end if;

  select * into v_habit
  from public.user_habits
  where id = p_new_habit_id
    and user_id = v_user_id
    and category = p_category;

  if not found then
    raise exception 'Selected habit was not found in your % library.', p_category;
  end if;

  update public.weekly_habits
  set habit_id = v_habit.id,
      title_snapshot = v_habit.title,
      tip_snapshot = v_habit.tip,
      effort_snapshot = v_habit.effort
  where id = v_weekly_habit_id
    and user_id = v_user_id;
end;
$$;

revoke all on function public.replace_weekly_habit(uuid, text, uuid) from public, anon;
grant execute on function public.replace_weekly_habit(uuid, text, uuid) to authenticated;

-- ============================================================================
-- 14. AUTOMATIC NEW-USER BOOTSTRAP (Runs ONLY on auth.users INSERT)
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_avatar text;
begin
  if jsonb_typeof(new.raw_user_meta_data -> 'full_name') = 'string' then
    v_name := left(btrim(new.raw_user_meta_data ->> 'full_name'), 120);
  elsif jsonb_typeof(new.raw_user_meta_data -> 'name') = 'string' then
    v_name := left(btrim(new.raw_user_meta_data ->> 'name'), 120);
  end if;

  if jsonb_typeof(new.raw_user_meta_data -> 'avatar_url') = 'string' then
    v_avatar := left(btrim(new.raw_user_meta_data ->> 'avatar_url'), 500);
  end if;

  insert into public.profiles (id, display_name, avatar_url)
  values (new.id, nullif(v_name, ''), nullif(v_avatar, ''))
  on conflict (id) do nothing;

  -- timezone intentionally stays NULL until detected from the user's browser
  insert into public.user_preferences (user_id, week_start_day, timezone)
  values (new.id, 'monday', null)
  on conflict (user_id) do nothing;

  insert into public.user_habits (
    user_id, starter_habit_id, category, title, tip, effort, tags,
    is_favourite, is_paused, is_custom
  )
  select
    new.id, s.id, s.category, s.title, s.tip, s.effort, s.tags,
    false, false, false
  from public.starter_habits s
  on conflict (user_id, starter_habit_id) where starter_habit_id is not null do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
