<?php
/**
 * The research PrepSession is built on, in plain language. Rendered on
 * used for the "Why this works" notes in study sessions.
 * Keep claims modest: effect sizes are averages across studies, and many come
 * from controlled experiments rather than real courses.
 */

declare(strict_types=1);

function science_principles(): array
{
    return [
        'retrieval' => [
            'title'   => 'Retrieval practice: test yourself instead of rereading',
            'icon'    => 'flash-outline',
            'summary' => 'Pulling an answer out of memory strengthens that memory far more than reading it again. It works even when you only answer in your head, and frequent low-stakes quizzing also lowers test anxiety.',
            'numbers' => 'Practice tests beat restudying by about half a standard deviation (g = 0.51 across 217 studies) and boost real classroom results by a similar amount (g = 0.50). Low-stakes quizzes reduced test anxiety (g = −0.52). Rereading and highlighting were rated among the least useful techniques.',
            'in_app'  => 'Every method is a form of retrieval: flashcards, quizzes, Speed Notes (writing down everything you remember), fill-in-the-blanks, recalling a mind map, and explaining (Feynman). Notes stay hidden while you recall; key takeaways appear only after the session.',
            'sources' => [
                ['Dunlosky et al. (2013), Psychological Science in the Public Interest', 'https://doi.org/10.1177/1529100612453266'],
                ['Adesope, Trevisan & Sundararajan (2017), Review of Educational Research', 'https://doi.org/10.3102/0034654316689306'],
                ['Yang et al. (2021), Psychological Bulletin', 'https://www.researchgate.net/publication/349906849_Testing_quizzing_boosts_classroom_learning_A_systematic_and_meta-analytic_review'],
                ['Yang et al. (2023), Educational Psychology Review: quizzes and test anxiety', 'https://link.springer.com/article/10.1007/s10648-023-09801-w'],
                ['Smith, Roediger & Karpicke (2013): covert retrieval works as well as overt', 'https://profiles.wustl.edu/en/publications/covert-retrieval-practice-benefits-retention-as-much-as-overt-ret/'],
            ],
        ],
        'spacing' => [
            'title'   => 'Spacing: the same study time, spread out, lasts much longer',
            'icon'    => 'calendar-outline',
            'summary' => 'Reviews spread over days beat the same amount of cramming. The ideal gap grows with how long you need to remember: for a test a week away, review after about a day; for a test a month away, after about a week and a half.',
            'numbers' => 'In a study of 1,350+ people, the best gap was roughly 10 to 20% of the time until the test, and good spacing could double retention compared with cramming.',
            'in_app'  => 'Exam plans space your sessions at ~15% of the time remaining (weekly when the exam is far off, daily at the end) and always include a review the day before. Cards that would next be due after the exam are pulled forward.',
            'sources' => [
                ['Cepeda, Vul, Rohrer, Wixted & Pashler (2008), Psychological Science', 'https://escholarship.org/uc/item/0kp5q19x'],
                ['Dunlosky et al. (2013): distributed practice rated high-utility', 'https://doi.org/10.1177/1529100612453266'],
            ],
        ],
        'relearning' => [
            'title'   => 'Successive relearning: recall it again in several sessions',
            'icon'    => 'repeat-outline',
            'summary' => 'Getting something right once is not the finish line. Recalling it correctly in each of several spaced sessions produces dramatically more durable memory than the same number of correct answers in one sitting.',
            'numbers' => 'One week later, students remembered 68% of items they had recalled once in each of three sessions, versus 26% when all three correct recalls happened in a single session.',
            'in_app'  => 'New cards must be recalled across short learning steps (1 min, 10 min) before they count as learned, missed quiz questions come back later in the same round until you get them right, and the spaced-repetition scheduler brings each card back in later sessions.',
            'sources' => [
                ['Rawson & Dunlosky (2022), Current Directions in Psychological Science', 'https://journals.sagepub.com/doi/full/10.1177/09637214221100484'],
            ],
        ],
        'scheduler' => [
            'title'   => 'A modern spaced-repetition scheduler (FSRS)',
            'icon'    => 'pulse-outline',
            'summary' => 'Each card has its own memory model: how difficult it is for you, how stable the memory is, and the probability you could recall it right now. Cards come back just as that probability drops to your chosen target (default 90%).',
            'numbers' => 'On an open benchmark of ~10,000 real study collections, FSRS-6 predicted recall more accurately than the classic SM-2 algorithm in 99.6% of them, so it wastes fewer reviews on cards you already know.',
            'in_app'  => 'PrepSession uses FSRS-6 (ported from the official open-source implementation and tested to match it exactly). In Settings, you can choose fewer reviews or a higher memory target.',
            'sources' => [
                ['FSRS algorithm (Open Spaced Repetition)', 'https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm'],
                ['SRS benchmark (Open Spaced Repetition)', 'https://github.com/open-spaced-repetition/srs-benchmark'],
            ],
        ],
        'pretesting' => [
            'title'   => 'Pretesting: guess before you study',
            'icon'    => 'help-buoy-outline',
            'summary' => 'Trying to answer questions before you have learned the material, even when you guess wrong, primes your brain to notice and keep the answers when you meet them.',
            'numbers' => 'A large body of experiments (reviewed in 2023) finds that prequestions improve memory for the tested material, especially when the correct answer is shown afterwards.',
            'in_app'  => 'When most of a deck is new, sessions open with a short warm-up pre-test. Guesses never count against your review schedule.',
            'sources' => [
                ['Pan & Carpenter (2023), Educational Psychology Review', 'https://eric.ed.gov/?id=EJ1393374'],
            ],
        ],
        'explaining' => [
            'title'   => 'Explaining and teaching (the Feynman technique)',
            'icon'    => 'chatbubbles-outline',
            'summary' => 'Explaining an idea in simple words forces you to connect it to what you know and exposes the parts you don\'t really understand. Teaching works best when the "student" asks questions back.',
            'numbers' => 'Prompting learners to self-explain improves learning (g = 0.55 across 64 reports). Teaching after preparing produced larger gains (g = 0.56) than preparing alone (g = 0.35), and interactive teaching beat one-way explaining.',
            'in_app'  => 'In the Feynman task you explain a concept, get feedback on gaps and jargon, then the AI plays a curious student who asks follow-up questions you answer.',
            'sources' => [
                ['Bisra et al. (2018), Educational Psychology Review', 'https://www.semanticscholar.org/paper/Inducing-Self-Explanation:-a-Meta-Analysis-Bisra-Liu/de1816b72878cfa538613aa02662373a0706accc'],
                ['Kobayashi (2019), Japanese Psychological Research', 'https://onlinelibrary.wiley.com/doi/10.1111/jpr.12221'],
            ],
        ],
        'elaboration' => [
            'title'   => 'Elaboration: ask why, and connect ideas',
            'icon'    => 'bulb-outline',
            'summary' => 'Asking "why is this true?" or "how does this connect to that?" links a new fact to what you already know, which makes it easier to understand and recall. It works best once you know a little about the topic. Making up your own examples also helps, but people overrate their own examples unless they compare them with an expert one.',
            'numbers' => 'Asking "why?" (elaborative interrogation) was rated moderately useful in the largest review of study techniques, with stronger effects for learners with some prior knowledge. Studying concrete examples improved classification of abstract concepts (d = 0.74 to 1.67). Generating examples gave moderate gains, but learners judged their own examples too optimistically; classifying given examples worked better.',
            'in_app'  => 'Why & How shows a fact from your deck and asks why it\'s true, or how it connects to another card. You write a short answer, then check your reasoning (with AI feedback and a model answer when available). "Give an example" prompts only appear with AI on, so your example is always compared with an expert one.',
            'sources' => [
                ['Dunlosky et al. (2013): elaborative interrogation and self-explanation', 'https://doi.org/10.1177/1529100612453266'],
                ['Rawson, Thomas & Jacoby (2015), Educational Psychology Review', 'https://link.springer.com/article/10.1007/s10648-014-9273-3'],
                ['Rawson & Dunlosky (2016): how effective is example generation?', 'https://link.springer.com/article/10.1007/s10648-016-9377-z'],
                ['Steininger, Wittwer & Voss (2022), Instructional Science: classifying beats generating examples', 'https://link.springer.com/article/10.1007/s11251-022-09584-7'],
            ],
        ],
        'comparison' => [
            'title'   => 'Compare and contrast look-alike ideas',
            'icon'    => 'git-compare-outline',
            'summary' => 'Many exam mistakes come from mixing up two similar ideas. Putting them side by side and sorting examples between them trains you to notice the features that actually tell them apart.',
            'numbers' => 'Across 57 experiments, comparing cases led to more learning than studying the same cases one at a time (d = 0.50). Seeing different categories side by side or interleaved helped learners discriminate between them; classifying examples beat reading or generating them.',
            'in_app'  => 'Tell Them Apart finds easily confused concepts in your material and asks you to sort short examples between them, with feedback after each one and a summary of the key differences. Without AI, it quizzes you on your most similar cards side by side.',
            'sources' => [
                ['Alfieri, Nokes-Malach & Schunn (2013), Educational Psychologist', 'https://www.lrdc.pitt.edu/schunn/papers/ContrastingCasesMeta-AlfieriEtAl2013.pdf'],
                ['Birnbaum, Kornell, Bjork & Bjork (2013): interleaving works by highlighting differences', 'https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/07/Birnbaum_Kornell_EBjork_RBjork_inpress.pdf'],
                ['Steininger, Wittwer & Voss (2022), Instructional Science', 'https://link.springer.com/article/10.1007/s11251-022-09584-7'],
            ],
        ],
        'errors' => [
            'title'   => 'Find and fix errors (once you know the basics)',
            'icon'    => 'search-outline',
            'summary' => 'Hunting for a mistake in someone else\'s explanation makes you check every claim against what you know. The benefit tends to show up later rather than straight away, and it helps most once you already have the basics; correct examples come first.',
            'numbers' => 'Students who found and fixed errors in worked problems did no better on an immediate test but clearly better a week later (d = 0.33). In a 2023 meta-analysis, correct examples alone helped more than incorrect ones, so error-finding is used for review, not first learning.',
            'in_app'  => 'Spot the Error appears in review and deep-understanding sessions, not first-pass learning. You tap the wrong sentences, say what they should be, then see the corrections. Without AI, it shows statements from your cards, some with swapped answers, to judge and correct.',
            'sources' => [
                ['McLaren, Adams & Mayer (2015), International Journal of AI in Education', 'https://link.springer.com/article/10.1007/s40593-015-0064-x'],
                ['Barbieri et al. (2023), Educational Psychology Review: worked examples meta-analysis', 'https://link.springer.com/article/10.1007/s10648-023-09745-1'],
                ['Metcalfe (2017), Annual Review of Psychology: learning from errors', 'https://www.annualreviews.org/content/journals/10.1146/annurev-psych-010416-044022'],
            ],
        ],
        'drawing' => [
            'title'   => 'Draw it, then compare',
            'icon'    => 'brush-outline',
            'summary' => 'Sketching a process or structure makes you decide what the parts are and how they connect. It helps most for things that have a shape (cycles, systems, anatomy, timelines) and when you compare your drawing with the real thing afterwards. For plain term definitions, writing works about as well.',
            'numbers' => 'Learner-generated drawing beat control conditions in 26 of 28 experiments (median d = 0.40). Support helped only when it got learners to integrate their drawing with the source, for example by comparing it with a provided illustration (g = 0.35). A 2025 study found no drawing advantage for memorising term definitions.',
            'in_app'  => 'Sketch It gives you a drawing canvas (pen, colours, arrows, labels). Draw from memory, then compare it with your notes, mind map and key terms, tick what you included, and get AI feedback on the drawing. It\'s used in deep-understanding sessions, not for vocabulary.',
            'sources' => [
                ['Fiorella & Mayer (2016), Educational Psychology Review: eight ways to promote generative learning', 'https://eric.ed.gov/?id=EJ1120458'],
                ['Fiorella & Zhang (2018): drawing boundary conditions for learning by drawing', 'https://www.semanticscholar.org/paper/Drawing-Boundary-Conditions-for-Learning-by-Drawing-Fiorella-Zhang/c957e11439308112f52d221cbea848b25b57a17f'],
                ['Meta-analysis of instructional support for drawing-to-learn (2025)', 'https://www.researchgate.net/publication/395648241_Without_Integration_Everything_Is_Nothing_A_Meta-Analysis_of_the_Effectiveness_of_Instructional_Support_for_Drawing-to-Learn'],
                ['Mykoniatis, Smith & Drake (2025): no drawing effect for term definitions', 'https://journals.sagepub.com/doi/10.1177/02762374241303266'],
            ],
        ],
        'worked' => [
            'title'   => 'Worked examples, then fade the help',
            'icon'    => 'footsteps-outline',
            'summary' => 'When you\'re new to a type of problem, studying a fully solved example teaches more than struggling through problems alone. Then the help should fade: finish a half-solved problem, then solve one yourself.',
            'numbers' => 'Worked examples improved maths performance with a medium effect (g = 0.48 across studies). In that 2023 meta-analysis, correct examples worked best, and studies that added "explain this step" prompts showed smaller benefits, so PrepSession shows the reasoning for each step instead of quizzing you on it.',
            'in_app'  => 'Worked Examples (AI) builds three problems from your material: one fully solved with the reason for each step, one with the last steps blanked for you to complete, and one to solve yourself. Sessions use it for maths, science and other problem-solving subjects.',
            'sources' => [
                ['Barbieri et al. (2023), Educational Psychology Review', 'https://link.springer.com/article/10.1007/s10648-023-09745-1'],
                ['Atkinson, Renkl & Merrill (2003), Journal of Educational Psychology: fading worked-out steps', 'https://psycnet.apa.org/doi/10.1037/0022-0663.95.4.774'],
            ],
        ],
        'practice_tests' => [
            'title'   => 'Mock exams: practise under test conditions',
            'icon'    => 'school-outline',
            'summary' => 'A timed, mixed test with no hints is retrieval practice that also rehearses the exam itself: pacing, switching topics, no notes. Seeing the answers after the whole test, rather than after every question, is at least as good for memory. Regular low-stakes testing also makes real exams feel less scary.',
            'numbers' => 'Delayed feedback led to better final-test scores than immediate feedback, and the advantage grew after a week. In a survey of 1,400+ students, 72% said regular retrieval practice made them less nervous for tests.',
            'in_app'  => 'Mock Exam mixes questions and cards from your decks under a timer, with a question map and flags. Results come at the end with a review of every miss, a "why did I miss it?" tag, and a retry round. Every answer updates your review schedule.',
            'sources' => [
                ['Butler, Karpicke & Roediger (2007), Journal of Experimental Psychology: Applied', 'https://www.semanticscholar.org/paper/The-effect-of-type-and-timing-of-feedback-on-from-Butler-Karpicke/cd74a3db54bc34bdc507cb5f7205dc0bc44c24e5'],
                ['Agarwal et al. (2014), Journal of Applied Research in Memory and Cognition', 'https://pdf.retrievalpractice.org/guide/Agarwal_etal_2014_JARMAC.pdf'],
                ['Adesope, Trevisan & Sundararajan (2017): practice tests', 'https://doi.org/10.3102/0034654316689306'],
            ],
        ],
        'session_design' => [
            'title'   => 'Session structure: warm up, learn, practise, deepen, wrap up',
            'icon'    => 'layers-outline',
            'summary' => 'Good lessons start with a few minutes recalling what came before, introduce new material in small steps with practice after each, and close by pulling out the main ideas. Different session types fit different moments: first learning, keeping things fresh, deep understanding, and exam practice.',
            'numbers' => 'Rosenshine\'s research-based principles begin with a short daily review and present new material in small steps with practice. Generative activities (self-testing, explaining, mapping, drawing, teaching) each improved learning in most experiments (median d ≈ 0.4 to 0.8).',
            'in_app'  => 'Pick a session type and PrepSession builds it in phases: a warm-up (a pre-test on new material, or a 2-minute brain dump of what you remember), learning, practice, deeper work, then a wrap-up where you write the main points from memory and name what\'s still fuzzy. That fuzzy point is offered as your next session\'s goal.',
            'sources' => [
                ['Rosenshine (2012), American Educator: Principles of Instruction', 'https://doe.louisiana.gov/docs/default-source/literacy/rosenshine-research-based-strategies.pdf?sfvrsn=d613d196_3'],
                ['Fiorella & Mayer (2016), Educational Psychology Review', 'https://eric.ed.gov/?id=EJ1120458'],
            ],
        ],
        'concept_maps' => [
            'title'   => 'Mind maps work when you build them from memory',
            'icon'    => 'git-network-outline',
            'summary' => 'Copying a concept map while looking at your notes is useful for organizing, but less effective than retrieval. Building the map from memory and then checking it is retrieval practice, and it works.',
            'numbers' => 'Retrieval practice beat studying with concept maps, even on a concept-mapping test. When students built maps from memory, it worked as well as other retrieval formats.',
            'in_app'  => 'Session mind-map tasks hide the labels (recall mode) or ask you to map from memory first, then compare with the reference map.',
            'sources' => [
                ['Karpicke & Blunt (2011), Science', 'https://www.science.org/doi/10.1126/science.1199327'],
                ['Blunt & Karpicke (2014), Journal of Educational Psychology', 'https://eric.ed.gov/?id=EJ1054476'],
            ],
        ],
        'interleaving' => [
            'title'   => 'Interleaving: mix related topics, but not everything',
            'icon'    => 'shuffle-outline',
            'summary' => 'Mixing similar, easily confused topics or problem types (e.g. different kinds of equations, related biology processes) teaches you to tell them apart. It does not help with vocabulary-style lists.',
            'numbers' => 'Average benefit g = 0.42, strongest when the categories are similar to each other. For word lists, mixing actually hurt.',
            'in_app'  => 'You can mix several related decks in one session; flashcards and quiz questions from them are shuffled together. For vocabulary decks, study them on their own.',
            'sources' => [
                ['Brunmair & Richter (2019), Psychological Bulletin', 'https://www.researchgate.net/publication/335004545_Similarity_matters_A_meta-analysis_of_interleaved_learning_and_its_moderators'],
            ],
        ],
        'subject_fit' => [
            'title'   => 'Match the method to the kind of knowledge',
            'icon'    => 'options-outline',
            'summary' => 'Facts, concepts and procedures are learned differently. Facts (definitions, vocabulary, dates, formulas) stick through retrieval practice spaced over time. Procedures (solving equations, balancing reactions, writing code) are learned from worked examples whose help fades, plus practice that mixes problem types so you learn which method fits which problem. Concepts (the why and how) grow from explaining, comparing look-alike ideas and drawing them.',
            'numbers' => 'The Knowledge-Learning-Instruction framework links each kind of knowledge to the learning it needs: memory and fluency, induction and refinement, or understanding and sense-making. In maths, mixing problem types instead of practising one type at a time raised scores on a test a month later (d = 0.79, 126 seventh-graders). Retrieval practice and spacing were rated the most broadly useful techniques across subjects.',
            'in_app'  => 'Gemini reads each deck once and estimates its mix of facts, concepts and procedures, and whether it is vocabulary, has look-alike ideas or is visual. Sessions then give more time to the methods that fit: worked examples and error-spotting for problem-solving topics, flashcards and fill-in-the-blanks for memorising, explaining and comparing for ideas. Gemini only classifies the material; the method choices follow these research findings.',
            'sources' => [
                ['Koedinger, Corbett & Perfetti (2012), Cognitive Science: the Knowledge-Learning-Instruction framework', 'https://doi.org/10.1111/j.1551-6709.2012.01245.x'],
                ['Rohrer, Dedrick & Stershic (2015), Journal of Educational Psychology: interleaved practice improves mathematics learning', 'https://eric.ed.gov/?id=EJ1071568'],
                ['Dunlosky et al. (2013), Psychological Science in the Public Interest: effective learning techniques', 'https://doi.org/10.1177/1529100612453266'],
            ],
        ],
        'metacognition' => [
            'title'   => 'Know what you know: confidence and calibration',
            'icon'    => 'speedometer-outline',
            'summary' => 'Our feeling of having learned is unreliable: cramming feels effective because it\'s fluent, even when it isn\'t. Rating your confidence and comparing it to results fixes that. Errors you were sure about are the easiest to correct once you see the right answer.',
            'numbers' => 'Learners rated cramming as better than spacing even after their own scores showed the opposite. Confident errors are corrected more readily than unsure ones (the hypercorrection effect).',
            'in_app'  => 'Quizzes ask how sure you are before showing the answer, sessions and the dashboard show how often "sure" was actually right, and confident mistakes are flagged for extra attention. With "Type answers" on, flashcards compare your answer with the real one word by word (which key ideas you got, which you missed) and suggest a rating, because judging against a clear standard cuts overconfidence.',
            'sources' => [
                ['Kornell & Bjork (2008), Psychological Science', 'https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/07/Kornell_Bjork_2008_PsychScience.pdf'],
                ['Butterfield & Metcalfe (2001): errors committed with high confidence are hypercorrected', 'https://www.researchgate.net/publication/11641193_Errors_Committed_with_High_Confidence_Are_Hypercorrected'],
                ['Metcalfe (2017), Annual Review of Psychology: learning from errors', 'https://www.annualreviews.org/content/journals/10.1146/annurev-psych-010416-044022'],
                ['Dunlosky, Hartwig, Rawson & Lipko (2011): idea-unit standards reduce overconfidence', 'https://www.researchgate.net/publication/45604645_Improving_college_students\'_evaluation_of_text_learning_using_idea-unit_standards'],
            ],
        ],
        'breaks' => [
            'title'   => 'Planned breaks, not willpower breaks',
            'icon'    => 'cafe-outline',
            'summary' => 'Taking short breaks on a fixed schedule leaves you less tired and more focused than breaking "when you feel like it". Movement and screen-free rest help most.',
            'numbers' => 'Students with fixed breaks (24 + 6 or 12 + 3 minutes) reported less fatigue and better concentration and finished the same work in less time than students who chose their own breaks. Micro-breaks give small boosts to energy (d ≈ 0.36).',
            'in_app'  => 'Choose a break rhythm (12 + 3, 25 + 5, or 50 + 10); breaks are built into your plan, with a timer and suggestions to move and look away from screens.',
            'sources' => [
                ['Biwer et al. (2023), British Journal of Educational Psychology', 'https://bpspsychub.onlinelibrary.wiley.com/doi/abs/10.1111/bjep.12593'],
                ['Albulescu et al. (2022), PLOS ONE', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9432722/'],
            ],
        ],
        'sleep' => [
            'title'   => 'Sleep between sessions',
            'icon'    => 'moon-outline',
            'summary' => 'Sleep consolidates what you studied. Splitting study across two days with a night in between beats two sessions on the same day.',
            'numbers' => 'Learners who studied, slept, then relearned needed about half as much practice and remembered more a week and even six months later.',
            'in_app'  => 'Exam plans put at most one session on each day and end with a review the day before the exam, not the night of.',
            'sources' => [
                ['Mazza et al. (2016), Psychological Science', 'https://doi.org/10.1177/0956797616659930'],
            ],
        ],
        'planning' => [
            'title'   => 'If-then plans: decide when and where',
            'icon'    => 'alarm-outline',
            'summary' => 'Intentions fail mostly because the moment to act slips by. Deciding in advance, "If it\'s 7 pm and I\'m at my desk, I start my session", makes follow-through far more likely.',
            'numbers' => 'Across 94 studies, if-then plans had a medium-to-large effect on reaching goals (d = 0.65).',
            'in_app'  => 'Exam plans ask for a time and place and export to your calendar with a reminder. Each session can start with a specific goal you check off at the end.',
            'sources' => [
                ['Gollwitzer & Sheeran (2006), Advances in Experimental Social Psychology', 'https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes'],
            ],
        ],
        'distraction' => [
            'title'   => 'Distractions: what the evidence does and doesn\'t say',
            'icon'    => 'phone-portrait-outline',
            'summary' => 'Using your phone or switching tasks while studying is consistently linked to worse results. The popular claim that a phone merely sitting on your desk drains brainpower did not hold up when retested.',
            'numbers' => 'Media multitasking is negatively associated with achievement (small effects across many studies). A direct replication of the "brain drain" study found no effect of phone location.',
            'in_app'  => 'Focus mode hides everything but the task, and your recap shows how often you left the tab, without overclaiming. When an unrelated to-do pops into your head, "Park a thought" (T) writes it down for after the session: making a plan for an unfinished task stops it from intruding.',
            'sources' => [
                ['Ruiz Pardo & Minda (2022): "brain drain" replication', 'https://pubmed.ncbi.nlm.nih.gov/36007374/'],
                ['Kates, Wu & Coryn (2018), Computers & Education: phone use and academic performance', 'https://www.researchgate.net/publication/326980532_The_effects_of_mobile_phone_use_on_academic_performance_A_meta-analysis'],
                ['Masicampo & Baumeister (2011), Journal of Personality and Social Psychology: plan making ends intrusive thoughts', 'https://users.wfu.edu/masicaej/MasicampoBaumeister2011JPSP.pdf'],
            ],
        ],
    ];
}

/** Which principles explain each study method / task (for "Why this works"). */
function science_for_methods(): array
{
    return [
        'flashcards' => ['retrieval', 'scheduler', 'relearning'],
        'quiz'       => ['retrieval', 'metacognition', 'relearning'],
        'mindmap'    => ['concept_maps', 'retrieval'],
        'speednotes' => ['retrieval'],
        'cloze'      => ['retrieval'],
        'feynman'    => ['explaining'],
        'elaborate'  => ['elaboration', 'explaining'],
        'contrast'   => ['comparison', 'interleaving'],
        'spoterror'  => ['errors', 'metacognition'],
        'sketch'     => ['drawing', 'concept_maps'],
        'worked'     => ['worked'],
        'mockexam'   => ['practice_tests', 'retrieval'],
        'pretest'    => ['pretesting'],
        'warmup'     => ['session_design', 'retrieval'],
        'exit'       => ['session_design', 'retrieval'],
        'typed'      => ['metacognition'],
        'park'       => ['distraction'],
        'break'      => ['breaks'],
        'mix'        => ['interleaving'],
        'subject'    => ['subject_fit', 'worked', 'interleaving'],
        'types'      => ['session_design', 'pretesting', 'elaboration'],
    ];
}
