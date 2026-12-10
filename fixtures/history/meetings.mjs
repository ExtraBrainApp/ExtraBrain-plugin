export const meetings = [
  {
    "key": "readiness",
    "activity": [
      23,
      27,
      26,
      24,
      26,
      27,
      28,
      20,
      27,
      27,
      27,
      20
    ],
    "id": "9c3a980e-5401-419c-b0e7-479b29f90e63",
    "daysBefore": 2,
    "startedAt": 1796749200,
    "title": "ExtraBrain AI onboarding walkthrough",
    "theme": "Product onboarding",
    "description": "A first-run rehearsal follows three provider paths, checks readiness before asking a question, and reviews how profiles and feedback help a new user finish the first session.",
    "facts": [
      [
        "The onboarding walkthrough starts with a question about a saved conversation.",
        "00:24"
      ],
      [
        "We planned eight onboarding scenarios: three for provider choice, three for the first answer and two for recovery.",
        "34:41"
      ],
      [
        "The handoff calls for a clear provider choice, a readiness check and a first meeting question.",
        "59:30"
      ]
    ],
    "analysis": [
      "What should the next reviewer be able to repeat?",
      "A first-run rehearsal follows three provider paths, checks readiness before asking a question, and reviews how profiles and feedback help a new user finish the first session."
    ],
    "screens": [
      [
        "00:45",
        "product",
        "Choosing an AI provider",
        "onboarding-ai-provider-chooser",
        "Compare the options from a new user’s point of view."
      ],
      [
        "13:10",
        "product",
        "Running a local model",
        "settings-local-gemma",
        "Confirm the model is available before the first question."
      ],
      [
        "30:40",
        "chart",
        "Onboarding review plan",
        "Provider choice|First answer|Recovery",
        "3|3|2",
        "Planned scenarios in the onboarding rehearsal"
      ],
      [
        "56:44",
        "product",
        "Feedback after the first answer",
        "settings-feedback",
        "Record the feature, screen and symptom in the user’s words."
      ]
    ]
  },
  {
    "key": "routing",
    "activity": [
      23,
      27,
      23,
      27,
      20,
      25,
      21,
      24,
      26,
      27,
      22,
      20
    ],
    "id": "fb0c8192-968f-4c7d-9252-ddda990eb10a",
    "daysBefore": 1,
    "startedAt": 1796835600,
    "title": "Live transcription and capture lab",
    "theme": "Audio & transcription",
    "description": "The team compared local and cloud transcription, rehearsed a microphone switch, and checked how a reviewer finds the original speaker turn in session history.",
    "facts": [
      [
        "Device changes and transcription quality are separate checks.",
        "09:45"
      ],
      [
        "The capture rehearsal has sixteen planned checks: four input cases, three permission cases, six transcript cases and three control cases.",
        "34:33"
      ],
      [
        "We covered input selection, permission recovery and returning to the same transcript.",
        "59:28"
      ]
    ],
    "analysis": [
      "What should the next reviewer be able to repeat?",
      "The team compared local and cloud transcription, rehearsed a microphone switch, and checked how a reviewer finds the original speaker turn in session history."
    ],
    "screens": [
      [
        "01:15",
        "product",
        "Local transcription setup",
        "onboarding-transcription-local",
        "Check the model status before starting the local pass."
      ],
      [
        "16:48",
        "product",
        "Input selection",
        "settings-audio",
        "Verify the microphone meter after switching inputs."
      ],
      [
        "33:33",
        "chart",
        "Capture test matrix",
        "Inputs|Permissions|Transcripts|Controls",
        "4|3|6|3",
        "Planned checks by area in the capture rehearsal"
      ],
      [
        "55:10",
        "product",
        "Capturing visual context",
        "main-screenshot-entry",
        "Inspect the attached screen alongside the conversation."
      ]
    ]
  },
  {
    "key": "kickoff",
    "activity": [
      28,
      27,
      27,
      28,
      23,
      9,
      22,
      22,
      27,
      23,
      26,
      26
    ],
    "id": "6fe6bc9d-94de-4c76-bfde-26a3a362d7b3",
    "daysBefore": 0,
    "startedAt": 1796922000,
    "title": "ExtraBrain AI release review",
    "theme": "Release planning",
    "description": "The team approved a walkthrough of session review and follow-up preparation. Live research remains a proposal. The next review will decide whether to include it in the first release.",
    "facts": [
      [
        "The release walkthrough covers session review and follow-up preparation in ExtraBrain.",
        "00:05"
      ],
      [
        "Could live research join the first release? We still need a product decision before we promise it.",
        "00:32"
      ],
      [
        "The research proposal has no assigned owner or release date.",
        "54:25"
      ]
    ],
    "analysis": [
      "Should live research be included in the first release?",
      "Live research remains open. The approved walkthrough covers session review and follow-up preparation."
    ],
    "screens": [
      [
        "01:04",
        "product",
        "ExtraBrain AI setup",
        "settings-extrabrain-ai",
        "Choose a ready provider for the walkthrough."
      ],
      [
        "12:14",
        "chart",
        "Walkthrough agenda",
        "Setup|Session review|Evidence|Preparation",
        "10|20|15|15",
        "Time budget in minutes for this working session"
      ],
      [
        "31:55",
        "product",
        "Questions with context",
        "main-analysis-followups",
        "Select a passage before you ask a follow-up."
      ],
      [
        "42:30",
        "ledger",
        "Release decision log",
        "01|Session review|Show the saved discussion and the evidence behind the decision.",
        "02|Preparation|Carry the open question into the next meeting.",
        "03|Live research|Return to product review for a release decision."
      ],
      [
        "58:13",
        "product",
        "Preparing the next review",
        "settings-reference-documents",
        "Bring the approved scope and one outstanding question."
      ]
    ]
  }
];
