// Frozen examples. Replace the revision when the evidence for an item changes.
// A check holds [label, try it, expected, observed]. A frame holds [file, caption].
const examples = {
  fare: {
    name: 'Last Fare', icon: 'skull.svg', art: 'cover.png', title: 'The first hour',
    subtitle: 'Roosevelt to Wabash · 60–90 min target',
    goal: 'Make one continuous trip from the Roosevelt platform to the bus on Wabash. Players carry their supplies, injuries and choices with them.',
    finish: 'A first-time player can finish the trip with any survivor. The playtest tells us where the tension works and where the pace drags.',
    source: 'Last Fare Campaign · P01 report · December 13, 2026',
    context: 'The source report covers campaign saves. This example adds a practice review and a question about the kiosk. The real campaign waits for the platform preview before its first review.',
    steps: [
      {key:'saves', code:'P01', title:'A transfer that lasts', kind:'review', revision:'P01-8f2d3ca946',
        prompt:'Does the campaign pass tell you enough to pick up where you left off?',
        frames:[
          ['infected-ticket.png','Mara’s saved trip'],
          ['resume-1-roosevelt.png','Darius back at Roosevelt'],
          ['replace.png','Replacing an existing trip']
        ],
        checks:[
          ['Read the saved trip','Save after taking damage. Return to Campaign.','The pass shows the survivor, objective, health and supplies.','Mara’s pass shows 82 HP, three tokens and an infection.'],
          ['Continue after quitting','Collect a parcel, save, quit and reopen the game. Choose Continue.','The survivor returns with the same inventory, position and clock.','All three survivors kept their progress. The parcel stayed collected.'],
          ['Protect an existing save','Choose New campaign while a trip is in progress.','Keep save is the default. Replacing the trip takes a separate choice.','The replacement prompt kept the existing trip selected.']
        ],
        result:'All three survivors resumed their trips. The recovery test also restored an earlier copy after a damaged save.',
        limits:'The tests used disposable profiles. They did not simulate a power cut.',
        changes:'What should change on the pass?'},
      {key:'kiosk', code:'Q1', title:'Finding the kiosk', kind:'question', revision:'kiosk-1',
        prompt:'How should a player find the optional food detour?',
        why:'This sets the first clue at Roosevelt. The save system can move ahead independently.',
        options:[['Light the kiosk sign','A flicker catches the eye without giving away the route.'],['Mark it on the map','Make the food stop easier to find on a first visit.'],['Leave it unmarked','Reward players who explore beyond the platform.']]},
      {key:'platform', code:'P02', title:'The empty platform', kind:'current', depends:'kiosk',
        prompt:'Reach the train by the direct route or risk a detour for food. Players with sound off should get the same warning before the first encounter.',
        proof:'Play both routes with all three survivors, restore a save on each route and compare the supplies carried on board.'},
      {key:'footsteps',code:'R1', title:'First footsteps', kind:'laterReview', prompt:'Play to the train once without a guide, then try the kiosk detour.',
        proof:'What did you notice before the first attack? How scarce did food feel? Where did you want a clearer clue?'},
      {key:'car',code:'P03',title:'Car 5583',prompt:'Carry the platform loadout onto the train and escape to Harrison.',proof:'Show that a survivor with very few supplies can read the warning and reach Harrison with sound off.'},
      {key:'circuit',code:'P04',title:'One live circuit',prompt:'Choose between the phones and a maintenance shortcut.',proof:'Show the cost of each choice, the changed route and the same outcome after reloading.'},
      {key:'harrison',code:'R2',kind:'laterReview',title:'The Harrison choice',prompt:'Play through the train and choose one circuit before seeing the other outcome.',proof:'What did you expect the circuit to cost? Which consequence should follow you to Wabash?'},
      {key:'tunnels',code:'P05',title:'An answer underground',prompt:'Follow Otis through the tunnels and find a shelter.',proof:'Test both routes without audio. Resume at the shelter with the correct injuries and items.'},
      {key:'records',code:'P06',title:'Spin City Records',prompt:'See the consequences of Harrison at the record store and reach the bus.',proof:'Play both versions from the shelter to the bus with each survivor.'},
      {key:'people',code:'R3',kind:'laterReview',title:'The people on Wabash',prompt:'Visit Spin City and check on the riders.',proof:'Who would you go back for? How did your choice change the visit?'},
      {key:'night',code:'P07',title:'The long night',prompt:'Balance quiet moments, encounters and supplies across the full trip.',proof:'Test the continuous route with all three survivors, both choices and minimal supplies.'},
      {key:'hour',code:'P08',title:'The first hour',prompt:'Prepare a Windows build and a spoiler-free playtest guide.',proof:'Check a clean launch, an earlier checkpoint and a complete playthrough.'},
      {key:'playtest',code:'R4',kind:'laterReview',title:'First-hour playtest',prompt:'Play from Roosevelt to the bus without a walkthrough.',proof:'How long did the trip take? What slowed you down? Would you keep playing?'},
      {key:'feedback',code:'P09',title:'What the playtest taught us',prompt:'Use player feedback to propose the scope of a larger demo.',proof:'Distinguish observed play from estimates and list the remaining risks.'},
      {key:'direction',code:'R5',kind:'laterReview',title:'The next production decision',prompt:'Decide what to keep, revise or shelve.',proof:'Which parts should stay? What limits should a larger demo respect?'}
    ]
  },
  sandusky: {
    name:'Fight for Sandusky', icon:'favicon.svg', art:'title-art.png', title:'Map upgrades',
    subtitle:'Sycamore houses · Seven chapters',
    goal:'Give every neighborhood its own rescue route. A player can duck inside, buy time at the door and escape through a window.',
    finish:'Every required rescue and exit stays reachable in solo and co-op. The team can tell when a barricade holds and when it is time to leave.',
    source:'Fight for Sandusky · Sycamore run · December 13, 2026',
    context:'The screenshots and timings come from the Sycamore run. Its review, the shortcut question and the queue here are examples. Earlier gameplay upgrades remain available for comparison.',
    steps:[
      {key:'sycamore',code:'M01',title:'Sycamore houses',kind:'review',revision:'sycamore-20261213-183415',
        prompt:'Does the sofa buy enough time to rescue a neighbor and get out through a window?',
        frames:[['map-break-in.png','Bigfoot at the side window'],['map-sycamore-coop-inside.png','Inside in co-op'],['map-sycamore-solo-escaped.png','Outside after the escape']],
        checks:[
          ['Barricade the door','Close the door during a chase, then push a sofa against it.','The sofa delays entry, but the door eventually gives way.','Bigfoot got in after 2.24 s with an open door, 5.17 s with a closed one and 9.30 s with the sofa.'],
          ['Rescue a neighbor','From spawn, go left for Mr. Ortiz or right for Dev. Follow the lit path inside.','You can reach either neighbor from the street.','Both rescues worked with enemies present.'],
          ['Climb through a window','Use Interact beside a marked window while the door is blocked.','You can climb outside if the landing is clear.','The player escaped as Bigfoot broke through the opposite window.'],
          ['Break a shortcut','Use salt or a can near a hedge, boarded door or cracked wall.','The gap opens a path through the block.','All three obstacles opened new routes.'],
          ['Survive a chase','Lead a pursuer inside and close the door.','The monster has to break through the door or find a new opening.','Bigfoot and Visitors both forced their way inside.']
        ],
        result:'The sofa added 4.13 seconds over a closed door. All 807 tests passed, including 35 Biscuit routes.',
        limits:'Touch controls were emulated. The timing comparison used a controlled chase.',
        changes:'What felt too slow or too easy?'},
      {key:'shortcut',code:'Q1',title:'Shortcut clues',kind:'question',revision:'shortcut-1',
        prompt:'How should players spot breakable walls on later maps?',why:'This affects the art for all seven maps. Indoor rescues can still be tested.',
        options:[['Keep the cracks visible','Use the same cue as Sycamore in every chapter.'],['Highlight on approach','Show a stronger cue only when a player gets close.'],['Teach it once','Show the cue on Sycamore and let players discover the rest.']]},
      {key:'campaign',code:'M02',title:'All seven maps',kind:'current',depends:'shortcut',prompt:'Carry indoor rescues and alternate exits into cabins, shops, labs and offices.',proof:'Check every chapter in solo and co-op. Test all 35 rescue routes, blocked landings, retries and campaign progress.'},
      {key:'tour',code:'R1',title:'Campaign playtest',kind:'laterReview',prompt:'Try a rescue in an unfamiliar building with a second player.',proof:'Was it clear how to get in and where to escape? Could both players follow the action?'},
      {key:'chains',code:'G01',title:'Rescue chains',kind:'verified',frames:[['chain-1440.png','Two-player rescue chain']],prompt:'Rescue another neighbor within eight seconds to refill the team’s dodge.',proof:'Watch the score and dodge meter as the next rescue lands.'},
      {key:'broadcast',code:'G02',title:'Broadcast UI',kind:'verified',frames:[['broadcast-1366-coop-title.png','The WSDK 07 title screen']],prompt:'The broadcast reacts to rescues, damage and a ready dodge.',proof:'Watch the ticker and compare reduced motion with the default animation.'},
      {key:'photos',code:'G03',title:'Photo assignments',kind:'verified',frames:[['photo-solo-photo.png','A completed photo assignment']],prompt:'Photograph the featured creature during its attack warning.',proof:'Check the headline, 400 points and the Clickbait Decoy after the flash.'},
      {key:'biscuit',code:'G04',title:'Biscuit the corgi',kind:'verified',frames:[['biscuit-solo-safe.png','Biscuit’s rescue on Sycamore']],prompt:'Send Biscuit to rescue one neighbor per chapter.',proof:'Follow the orange paw and check that the rescue counts toward the chain.'}
    ]
  }
};
