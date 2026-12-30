"use client";
import { useEffect, useState } from "react";

export function ShowJson({ url }) {
  const [text, setText] = useState("Loading");
  useEffect(() => void fetch(url).then((answer) => answer.text()).then(setText), [url]);
  return <pre>{text}</pre>;
}
