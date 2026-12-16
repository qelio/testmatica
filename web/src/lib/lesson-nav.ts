"use client";

import {createContext, useContext, useEffect} from "react";
import {usePathname} from "next/navigation";

export const LessonPath = createContext<(path: string) => void>(() => {});

// Назначение и попытка используют общие адреса для уроков и тестов.
export function useLessonNav(isLesson: boolean) {
  const path = usePathname();
  const setPath = useContext(LessonPath);
  useEffect(() => {
    if (!isLesson) return;
    setPath(path);
    return () => setPath("");
  }, [path, isLesson, setPath]);
}
