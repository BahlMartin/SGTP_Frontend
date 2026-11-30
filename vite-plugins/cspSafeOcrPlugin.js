import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const OPENCV_ID_SUFFIX = '/@techstark/opencv-js/dist/opencv.js'
const RESIDUAL_OPENCV_EVAL_RE = /(?:\bnew\s+Function\b|\bnew_\(\s*Function\b|\beval\s*\()/
const CHUNK_EVAL_RE = /(?:\bnew\s+Function\b|\bFunction\s*\(|\beval\s*\(|,\s*Function\s*,|\(\s*Function\s*,)/

const OPENCV_EMBIND_PATCHES = [
  {
    name: 'createNamedFunction',
    target:
      'function createNamedFunction(name,body){name=makeLegalFunctionName(name);return new Function("body","return function "+name+"() {\\n"+\'    "use strict";\'+"    return body.apply(this, arguments);\\n"+"};\\n")(body)}',
    replacement:
      'function createNamedFunction(name,body){name=makeLegalFunctionName(name);var fn=function(){"use strict";return body.apply(this,arguments)};try{Object.defineProperty(fn,"name",{value:name,configurable:true})}catch(e){}return fn}'
  },
  {
    name: 'makeDynCaller',
    target:
      'function makeDynCaller(dynCall){var args=[];for(var i=1;i<signature.length;++i){args.push("a"+i)}var name="dynCall_"+signature+"_"+rawFunction;var body="return function "+name+"("+args.join(", ")+") {\\n";body+="    return dynCall(rawFunction"+(args.length?", ":"")+args.join(", ")+");\\n";body+="};\\n";return new Function("dynCall","rawFunction",body)(dynCall,rawFunction)}',
    replacement:
      'function makeDynCaller(dynCall){var argCount=signature.length-1;return function(){var callArgs=new Array(argCount+1);callArgs[0]=rawFunction;for(var i=0;i<argCount;++i){callArgs[i+1]=arguments[i]}return dynCall.apply(null,callArgs)}}'
  },
  {
    name: 'craftInvokerFunction',
    target:
      'function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and \'this\' types!")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!=="void";var argsList="";var argsListWired="";for(var i=0;i<argCount-2;++i){argsList+=(i!==0?", ":"")+"arg"+i;argsListWired+=(i!==0?", ":"")+"arg"+i+"Wired"}var invokerFnBody="return function "+makeLegalFunctionName(humanName)+"("+argsList+") {\\n"+"if (arguments.length !== "+(argCount-2)+") {\\n"+"throwBindingError(\'function "+humanName+" called with \' + arguments.length + \' arguments, expected "+(argCount-2)+" args!\');\\n"+"}\\n";if(needsDestructorStack){invokerFnBody+="var destructors = [];\\n"}var dtorStack=needsDestructorStack?"destructors":"null";var args1=["throwBindingError","invoker","fn","runDestructors","retType","classParam"];var args2=[throwBindingError,cppInvokerFunc,cppTargetFunc,runDestructors,argTypes[0],argTypes[1]];if(isClassMethodFunc){invokerFnBody+="var thisWired = classParam.toWireType("+dtorStack+", this);\\n"}for(var i=0;i<argCount-2;++i){invokerFnBody+="var arg"+i+"Wired = argType"+i+".toWireType("+dtorStack+", arg"+i+"); // "+argTypes[i+2].name+"\\n";args1.push("argType"+i);args2.push(argTypes[i+2])}if(isClassMethodFunc){argsListWired="thisWired"+(argsListWired.length>0?", ":"")+argsListWired}invokerFnBody+=(returns?"var rv = ":"")+"invoker(fn"+(argsListWired.length>0?", ":"")+argsListWired+");\\n";if(needsDestructorStack){invokerFnBody+="runDestructors(destructors);\\n"}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){var paramName=i===1?"thisWired":"arg"+(i-2)+"Wired";if(argTypes[i].destructorFunction!==null){invokerFnBody+=paramName+"_dtor("+paramName+"); // "+argTypes[i].name+"\\n";args1.push(paramName+"_dtor");args2.push(argTypes[i].destructorFunction)}}}if(returns){invokerFnBody+="var ret = retType.fromWireType(rv);\\n"+"return ret;\\n"}else{}invokerFnBody+="}\\n";args1.push(invokerFnBody);var invokerFunction=new_(Function,args1).apply(null,args2);return invokerFunction}',
    replacement:
      'function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and \'this\' types!")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!=="void";var expectedArgCount=argCount-2;var retType=argTypes[0];var classParam=argTypes[1];var invokerFunction=function(){if(arguments.length!==expectedArgCount){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expectedArgCount+" args!")}var destructors=needsDestructorStack?[]:null;var callArgs=[cppTargetFunc];var thisWired;if(isClassMethodFunc){thisWired=classParam.toWireType(destructors,this);callArgs.push(thisWired)}var wiredArgs=new Array(expectedArgCount);for(var i=0;i<expectedArgCount;++i){wiredArgs[i]=argTypes[i+2].toWireType(destructors,arguments[i]);callArgs.push(wiredArgs[i])}var rv=cppInvokerFunc.apply(null,callArgs);if(needsDestructorStack){runDestructors(destructors)}else{if(isClassMethodFunc&&classParam.destructorFunction!==null){classParam.destructorFunction(thisWired)}for(var i=0;i<expectedArgCount;++i){if(argTypes[i+2].destructorFunction!==null){argTypes[i+2].destructorFunction(wiredArgs[i])}}}if(returns){return retType.fromWireType(rv)}};try{Object.defineProperty(invokerFunction,"name",{value:makeLegalFunctionName(humanName),configurable:true})}catch(e){}return invokerFunction}'
  },
  {
    name: '__emval_get_method_caller',
    target:
      'function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var signatureName=retType.name+"_$"+types.slice(1).map(function(t){return t.name}).join("_")+"$";var params=["retType"];var args=[retType];var argsList="";for(var i=0;i<argCount-1;++i){argsList+=(i!==0?", ":"")+"arg"+i;params.push("argType"+i);args.push(types[1+i])}var functionName=makeLegalFunctionName("methodCaller_"+signatureName);var functionBody="return function "+functionName+"(handle, name, destructors, args) {\\n";var offset=0;for(var i=0;i<argCount-1;++i){functionBody+="    var arg"+i+" = argType"+i+".readValueFromPointer(args"+(offset?"+"+offset:"")+");\\n";offset+=types[i+1]["argPackAdvance"]}functionBody+="    var rv = handle[name]("+argsList+");\\n";for(var i=0;i<argCount-1;++i){if(types[i+1]["deleteObject"]){functionBody+="    argType"+i+".deleteObject(arg"+i+");\\n"}}if(!retType.isVoid){functionBody+="    return retType.toWireType(destructors, rv);\\n"}functionBody+="};\\n";params.push(functionBody);var invokerFunction=new_(Function,params).apply(null,args);return __emval_addMethodCaller(invokerFunction)}',
    replacement:
      'function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var signatureName=retType.name+"_$"+types.slice(1).map(function(t){return t.name}).join("_")+"$";var functionName=makeLegalFunctionName("methodCaller_"+signatureName);var argTypesList=types.slice(1);var invokerFunction=function(handle,name,destructors,args){var offset=0;var callArgs=new Array(argTypesList.length);for(var i=0;i<argTypesList.length;++i){callArgs[i]=argTypesList[i].readValueFromPointer(args+offset);offset+=argTypesList[i]["argPackAdvance"]}var rv=handle[name].apply(handle,callArgs);for(var i=0;i<argTypesList.length;++i){if(argTypesList[i]["deleteObject"]){argTypesList[i].deleteObject(callArgs[i])}}if(!retType.isVoid){return retType.toWireType(destructors,rv)}};try{Object.defineProperty(invokerFunction,"name",{value:functionName,configurable:true})}catch(e){}return __emval_addMethodCaller(invokerFunction)}'
  }
]

/**
 * Replaces Embind dynamic `new Function(...)` calls in `@techstark/opencv-js`
 * with static `DYNAMIC_EXECUTION=0`-equivalent closures and enforces a build-time
 * guard ensuring zero `eval`/`Function` calls in emitted JS chunks.
 */
export function opencvCspSafePlugin() {
  return {
    name: 'opencv-csp-safe',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0].replace(/\\/g, '/')
      if (!cleanId.endsWith(OPENCV_ID_SUFFIX)) {
        return null
      }

      let transformed = code
      for (const patch of OPENCV_EMBIND_PATCHES) {
        if (!transformed.includes(patch.target)) {
          this.error(
            `[opencv-csp-safe] Expected Embind pattern "${patch.name}" not found in ${cleanId}. Update cspSafeOcrPlugin.js for this @techstark/opencv-js version.`
          )
        }
        transformed = transformed.replace(patch.target, () => patch.replacement)
      }

      const residual = RESIDUAL_OPENCV_EVAL_RE.exec(transformed)
      if (residual) {
        this.error(
          `[opencv-csp-safe] Residual dynamic code execution found in ${cleanId} at index ${residual.index}: ${transformed.slice(Math.max(0, residual.index - 40), residual.index + 80)}`
        )
      }

      return { code: transformed, map: null }
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') {
          continue
        }
        const match = CHUNK_EVAL_RE.exec(item.code)
        if (match) {
          const snippet = item.code.slice(Math.max(0, match.index - 40), match.index + 80)
          this.error(
            `[opencv-csp-safe] CSP violation risk: dynamic Function/eval detected in chunk "${item.fileName}" at index ${match.index}: ${snippet}`
          )
        }
      }
    }
  }
}

/**
 * Mirrors Vercel production security headers (including CSP) in `vite preview`
 * using `vercel.json` as the single source of truth, without affecting `vite dev`.
 */
export function vercelPreviewCspPlugin() {
  return {
    name: 'vercel-preview-csp',
    configurePreviewServer(server) {
      const vercelPath = fileURLToPath(new URL('../vercel.json', import.meta.url))
      const vercelConfig = JSON.parse(fs.readFileSync(vercelPath, 'utf8'))
      const headerBlocks = Array.isArray(vercelConfig.headers) ? vercelConfig.headers : []
      const globalHeaders = headerBlocks.find((entry) => entry.source === '/(.*)')?.headers || []
      const swHeaders = headerBlocks.find((entry) => entry.source === '/sw.js')?.headers || []

      server.middlewares.use((req, res, next) => {
        for (const h of globalHeaders) {
          res.setHeader(h.key, h.value)
        }
        const reqPath = (req.url || '').split('?')[0]
        if (reqPath === '/sw.js') {
          for (const h of swHeaders) {
            res.setHeader(h.key, h.value)
          }
        }
        next()
      })
    }
  }
}
