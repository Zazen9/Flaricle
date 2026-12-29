/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import React from "react";
import { SafeAnchor, type SafeAnchorProps } from "../SafeAnchor/SafeAnchor";

interface Topic {
  label: string;
  name: string;
  url?: string;
  overflow?: boolean;
}

export function TopicsWidget({ dispatch }: Pick<SafeAnchorProps, "dispatch">) {
  const topics: Topic[] = [
    { label: "Technology", name: "technology" },
    { label: "Science", name: "science" },
    { label: "Self-Improvement", name: "self-improvement" },
    { label: "Travel", name: "travel" },
    { label: "Career", name: "career" },
    { label: "Entertainment", name: "entertainment" },
    { label: "Food", name: "food" },
    { label: "Health", name: "health" },
    {
      label: "Must-Reads",
      name: "must-reads",
      url: "https://getpocket.com/collections",
    },
  ];

  function mapTopicItem(topic: Topic) {
    return (
      <li
        key={topic.name}
        className={topic.overflow ? "ds-topics-widget-list-overflow-item" : ""}
      >
        <SafeAnchor
          url={topic.url || `https://getpocket.com/explore/${topic.name}`}
          dispatch={dispatch}
        >
          {topic.label}
        </SafeAnchor>
      </li>
    );
  }

  return (
    <div className="ds-topics-widget">
      <header className="ds-topics-widget-header">Popular Topics</header>
      <hr />
      <div className="ds-topics-widget-list-container">
        <ul>{topics.map(mapTopicItem)}</ul>
      </div>
      <SafeAnchor
        className="ds-topics-widget-button button primary"
        url="https://getpocket.com/"
        dispatch={dispatch}
      >
        More Topics
      </SafeAnchor>
    </div>
  );
}
