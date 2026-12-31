import React from 'react'
import * as Primitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
export const Dialog=Primitive.Root
export const DialogTrigger=Primitive.Trigger
export const DialogTitle=Primitive.Title
export const DialogDescription=Primitive.Description
export function DialogContent({children}){
  return <Primitive.Portal>
    <Primitive.Overlay className="fixed inset-0 bg-slate-950/40 z-40"/>
    <Primitive.Content data-lenis-prevent className="fixed top-1/2 left-1/2 z-50 max-h-[84dvh] overflow-auto w-[min(92vw,480px)] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-background p-6 shadow-xl">
      {children}
      <Primitive.Close asChild><Button variant="ghost" className="absolute top-3 right-3 px-2" aria-label="关闭详情"><X size={20}/></Button></Primitive.Close>
    </Primitive.Content>
  </Primitive.Portal>
}
